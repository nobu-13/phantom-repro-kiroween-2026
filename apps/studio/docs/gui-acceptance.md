# Phantom Studio GUI acceptance runbook (human terminal)

> Every step below is run by the **human** in a terminal. The agent has not run Electron, Playwright or the
> packaging tool. Scope: local Studio GUI validation only. No REAL_OS, VM / Lima, Product Runner or Candidate
> Generator is involved; the Studio build contains none of them (static test `test/static/boundary.test.ts`).

Prerequisites: macOS arm64, Node.js ≥ 22.18 (maintainer: 26.8.1), dependencies installed from the lockfile, the
repository at the reviewed commit, no other Phantom Studio window open. Paths below are relative to the
repository root `phantom-repro/`.

Record for every step: the exact command, exit code, macOS version, `node -v`, and anything unexpected.

## Step 1 — Build

| | |
|---|---|
| Working directory | `apps/studio` |
| Commands | `node scripts/build.mjs` then `node scripts/verify-build.mjs` |
| Expected output | `PHANTOM_STUDIO_BUILD_OK main+preload+renderer`, then eight `PASS` lines and `PHANTOM_STUDIO_BUILD_VERIFY_OK` |
| Files created | `apps/studio/dist/electron/main.cjs`, `dist/electron/preload.cjs`, `dist/renderer/**` (git-ignored). Previous `dist/electron` and `dist/renderer` are emptied first |
| Side effects | None outside `apps/studio/dist` (Vite may use a cache under `node_modules/.vite`) |
| Success | Both markers printed, exit code 0. `verify-build.mjs` checks the content of the build, not its age: also confirm that `dist/electron/main.cjs`, `dist/electron/preload.cjs` and `dist/renderer/index.html` are newer than the start of this run and that `dist/renderer` contains the texts `Fixture (hand-written synthetic RunRecords)` and `GENERATED · NOT RUN` (the freshness block of [docs/safe-demo-path.md](../../../docs/safe-demo-path.md), Step 4b). An older `dist` is not acceptable |
| Failure recovery | Re-run `npm run typecheck` and `npx --no-install vitest run` in `apps/studio`; send the FAIL check names (they never contain file contents) |

## Step 2 — Prepare the synthetic test workspace

| | |
|---|---|
| Working directory | `apps/studio` |
| Command | `node test/e2e/prepare-workspace.ts` then `export PHANTOM_STUDIO_E2E_WORKSPACE=<path printed>` |
| Expected output | `PHANTOM_STUDIO_E2E_WORKSPACE=/var/folders/…/T/phantom-studio-e2e-XXXXXX` |
| Files created | Only inside that new directory (mode 0700): `bundles/{baseline,mocked-phantom,claimed-observations,tampered-sha,not-a-bundle}`, `drafts/{valid.phantom-draft.json,malformed.json,invalid-schema.json}`, `user-data/{shell,bundles,drafts,settings}/` (each with marker; the parent has none), `saved/`, `screenshots/`, `playwright-output/` |
| Side effects | None. In-process synthetic CLI (hand-written fixture, SYNTHETIC / NOT REAL_OS VERIFIED); no child process, no network |
| Success | Exit 0 and the line above. Expected results of the fixtures are fixed by `test/main/e2e-workspace.test.ts` |
| Failure recovery | Delete the half-made directory (`rm -rf "$PHANTOM_STUDIO_E2E_WORKSPACE"`) and run the command again |

## Step 3 — Manual Electron launch (isolated user data)

| | |
|---|---|
| Working directory | `apps/studio` |
| Command | `npx --no-install electron . --phantom-studio-test-user-data="$PHANTOM_STUDIO_E2E_WORKSPACE/user-data/shell"` |
| Expected | One window "Phantom Studio", Prepare screen (WP-5; Home before), top-right labels SYNTHETIC / NOT REAL_OS VERIFIED |
| Files created | Chromium profile files (Preferences, caches, Local Storage, Crashpad) and, if you change a preference, `phantom-studio-settings.json` — all inside `$PHANTOM_STUDIO_E2E_WORKSPACE/user-data/shell` |
| Side effects | None outside the workspace. A wrong or missing directory makes the app print `PHANTOM_STUDIO_TEST_USER_DATA_REFUSED <reason>` and exit 2 instead of using your real user data |
| Manual checks | Open `bundles/baseline` with the real folder dialog → PASS with the wizard artwork; open `bundles/tampered-sha` → REJECTED `bundle_file_sha256_mismatch`; save a draft into `saved/` with the real save dialog |
| Exit | Cmd+Q (closing the window alone keeps the app in the macOS Dock) |
| Failure recovery | Blank window: run step 1 again, then launch with DevTools (View > Toggle Developer Tools, unpackaged only) and report console errors. Window not appearing: check that no other Phantom Studio instance uses the same user-data directory |

Without `--phantom-studio-test-user-data`, Electron uses `~/Library/Application Support/Phantom Studio`. Use the
switch for acceptance runs.

## Step 4 — Playwright GUI E2E (also collects screenshots)

| | |
|---|---|
| Working directory | `apps/studio` (same shell, with `PHANTOM_STUDIO_E2E_WORKSPACE` exported) |
| Command | `npx --no-install playwright test -c test/e2e/playwright.config.ts` |
| Expected output | WP-5 Phase 5: 27 `✓` lines (G-01, G-02, five G-03 tests — one per screen (four screens: Prepare, Phantom Studio, Evidence, Settings) plus NOT RUN/assets —, G-04 … G-23), then `27 passed`. Phase 2–4: 26 tests (no G-23, human-run 26/26 PASS); Phase 1: 25 tests. Before WP-5: 26 tests (eight screens); runs 2 and 6 had 24 tests |
| Files created | `$WS/screenshots/*.png` (WP-5 Phase 2–4: 24; Phase 1: 19; 21 before WP-5), `$WS/saved/e2e.phantom-draft.json`, `$WS/user-data/**`, `$WS/playwright-output/**`; Playwright's transform cache under the OS temp dir |
| Side effects | Starts a fresh Electron app for every test (WP-5 Phase 5: 28 launches for 27 tests; G-16 restarts once), one at a time. Playwright adds `--inspect=0` and `--remote-debugging-port=0` and connects over the loopback interface to the debugging endpoints of that Electron only (WP-4 limited loopback exception, `prep-policy.json`; the listening addresses must be observed during the run, see below). The tests replace the native file dialogs **inside the launched app** with functions returning workspace paths; the reader, Verifier, IPC and file system are real. All network probes use `*.invalid` hosts |
| Success | `24 passed`, exit 0. A failing test no longer skips the others (no serial mode); each test also fails on unexpected renderer or console errors |
| Failure recovery | Re-run a single test: `npx --no-install playwright test -c test/e2e/playwright.config.ts -g "G-08"`. A workspace prepared at `f8ab9f5` or earlier lacks `user-data/<group>`: prepare a new one (step 2). If many fail at G-01, run step 3 manually to see whether the window loads. For a fresh state, repeat step 2 (new workspace) and export the new path |

| Test | Acceptance item |
|---|---|
| G-01 | Isolation: `app://studio`, no `require`/`process` in the page, ten preload functions (nine until HD-0023 T4 added `generateCaseFlow`), user data isolated |
| G-02 | External navigation, `window.open` and `fetch` refused |
| G-03 (×5) | One test per screen (WP-5: four screens, Prepare, Phantom Studio, Evidence, Settings): reached by real navigation, heading text and focus, active item, characteristic content; plus NOT RUN without a bundle, phantom PNG and fonts load. The former Home, Target & Conditions, Generate & Compare, Share Review and Import / Re-run screens are parts of Prepare, Evidence and Settings and are covered by G-12, G-13, G-18, G-19, G-21 and G-22 |
| G-04 | Disabled operations are truthful: Generate available, Compare disabled until a phantom is generated, running the four cells disabled with its reason (expectation changed by HD-0023 T4; not yet run by a human since then) |
| G-05, G-06 | Bundle opening and re-verification of the fixture bundle: PASS artwork only with Verifier PASS, labels, executed trials 0 (the fixture origin) |
| G-07 | Dialog cancel keeps the open bundle |
| G-08, G-09 | FAIL `target_was_mocked`, UNVERIFIED `observation_provenance_insufficient`, no PASS artwork |
| G-10 | Malformed bundles REJECTED (`bundle_file_sha256_mismatch`, `bundle_entries_unexpected`) |
| G-11 | Bundle closing returns to NOT RUN; files unchanged |
| G-12 | Draft validation, cancelled save writes nothing, explicit save writes DRAFT_UNVERIFIED JSON |
| G-13 | Draft opening: valid imported, malformed and schema-invalid refused |
| G-14 | Keyboard: skip link, sidebar, tabs with arrow keys |
| G-15 | Narrow window 1024 × 680: no horizontal overflow, panels visible |
| G-16 | Settings persistence across a restart; reset |
| G-17 | Clean exit (code 0) |
| G-18 | Prepare > Sample phantom (formerly Generate & Compare) over the bundled case (HD-0023 T4): notification `P0 and P1 generated for candy-counter and bound to the Four-Cell Plan. NOT RUN: no trial ran, no verdict.`, status `GENERATED · NOT RUN`, P0 / P1 candidate digests, 24 planned trials, no PASS artwork; afterwards Compare is enabled and Phantom Studio still shows NOT RUN. Never run by a human yet |
| G-19 | WP-5 Prepare: three separate tools (Conditions draft, Sample phantom, Verify a synthetic bundle), each with Input / Process / Output / Limits, no numbered steps; the sample bundle commands write into a new folder outside the repository. Never run by a human yet |
| G-20 | WP-5 state characters: for PASS, FAIL, UNVERIFIED and REJECTED bundles exactly one state character with the matching status, decoded at its original size (FAIL 1024 × 1536, the others 1122 × 1402), inside the Verification panel at 1440 × 900 and 1024 × 680, with the status name as text. NOT RUN is checked in G-03 and G-11. The halo / fringe review on the background is a human visual check. Never run by a human yet |
| G-23 | WP-5 Phase 5: with `prefers-reduced-motion: reduce` emulated, no animation runs on the character or the phantom and every state (PASS, FAIL, UNVERIFIED, REJECTED) is still shown with its text, twice over; the Verification art frame keeps its height while a character loads (AC-P4). Records AC-P3 (open-to-decoded time: min, median, max, mean, first and second round) and AC-P5 (app working set at start and end) as MEASURED, without a threshold, in the attachment `ac-p3-p5-measurements` and stdout `AC_P3_P5_MEASUREMENTS`. Never run by a human yet |
| G-21 | WP-5 Evidence > Share readiness (formerly Share Review): five prerequisites absent / not run; Create share package, Generate public summary and Approve sharing refused with their reasons; nothing happens on a click. Never run by a human yet |
| G-22 | WP-5 Settings > What this build can do (formerly the Home readiness): Runner NOT INTEGRATED, REAL_OS and Sharing NOT AUTHORIZED, Measured DISABLED, the generator named "Sample phantom generator (candy-counter only)". Never run by a human yet |

## Run history

| Run | Commit | Result | Cause | Fix |
|---|---|---|---|---|
| 1 (human) | `f8ab9f5` | G-01, G-02 PASS; G-03 FAIL (`locator.click` timeout, "waiting for navigation to finish..."); G-04 … G-17 not run | Test harness. G-02 assigned `window.location.href`; the app correctly cancelled it in `will-navigate`, but Playwright keeps a pending navigation for a cancelled renderer-initiated navigation (microsoft/playwright#33806), so every later action on that shared page waited forever. `mode: 'serial'` then skipped all remaining tests | Test-scoped app per test (`fixtures.ts`), the navigation probe is the last page action of G-02 and is checked through `webContents.getURL()`, no serial mode, navigation verified by heading / focus / `aria-current`, one test per screen. App unchanged except a `data-toast-id` attribute used to wait for the main process's answer |
| 2 (human) | `bed94a3` | 24/24 PASS; visual review NOT ACCEPTED | Layout, see [visual-review.md](visual-review.md) round 1 | Visual-quality batch; layout assertions added to G-04, G-05, G-12, G-15 (still 24 cases) |
| 3 (human) | `01fe48c` | 22 PASS, 2 FAIL (G-05 "notification dock overlaps evidence"; G-06 "Test timeout … while setting up studio") | G-05: test assertion. It compared raw layout boxes; the Evidence panel's box continues below the scrolling content area, where the in-flow dock sits, without being covered (the dock is outside `<main>`). G-06: harness. Started right after G-05 failed, in the same `user-data/bundles` profile; the new instance wrote nothing for 60 s (no `DevToolsActivePort`), while G-07 in the same group started normally one second later. Most likely the previous test's Electron still held the Chromium profile lock while the worker restarted; not proven (no process list or diagnostics were captured) | G-05: hit-testing (`elementFromPoint`) of the visible part of each Studio area plus "dock below the content area", in PASS / FAIL / UNVERIFIED / REJECTED and at 1024 × 680. G-06: fresh user-data directory per test, named and bounded startup phases, teardown that cannot wait forever (kills only its own child after a failed graceful close), Electron stdout/stderr and lock state attached on failure |
| 4 (human) | `d0ff9d8` | Focused G-05/G-06: 2 PASS. Full: 20 PASS, 4 FAIL (G-01, G-02, G-17 "launch failed after 15001 ms"; G-16 "expected 130, received false") | G-16: test defect, proven. The app wrote `user-data/settings/run-rpTJZN/phantom-studio-settings.json` (motion `reduce`, textScale 130); the test polled `user-data/settings/phantom-studio-settings.json`, the group directory used before per-test profiles. Launch: harness defect, proven in part. The round-3 wrapper raced `electron.launch` against its own 15 s timer (half Playwright's default); when it fired, the still-starting Electron had no handle and was never closed by the fixture. The failed profiles contain `DevToolsActivePort` (Chromium did start) and a stale `SingletonLock` of their own pid (left by a non-graceful end; it does not show contention, since every profile was fresh). Why those launches took > 15 s is unresolved: all three were the first launch of a fresh worker (G-01 first of the run, G-02 and G-17 after a worker restart) | G-16 reads `studio.settingsFile` and checks the restarted app's `userData`. Launch: no outer race; Playwright-owned timeouts (launch 30 s = default), handle registered as soon as launch returns, teardown always, timings attached to every test, Chromium log file, worker launch ordinal and profile state in diagnostics |
| 5 (human) | `7a07730` | G-16 focused PASS. Full: 19 PASS, 5 FAIL — the first five tests, each `electron.launch: Timeout 30000ms exceeded`, each the first launch of a new worker (workers 0–4); everything afterwards passed | NOT_PROVEN. Evidence: every failed profile has `DevToolsActivePort` (Chromium's DevTools server started) and its own stale `SingletonLock` (fresh profiles: no contention); Chromium preferences were written ~10 s after start, so the browser process ran. The `--enable-logging=file` log was empty for all 24 launches (also the 19 successes), and the same failure occurred in round 4 without that flag, so the flag is not the cause. The harness passed `executablePath`, and Playwright 1.65 then skips its Electron loader (`-r loader.js`), which defers the app's `ready` event until Playwright has connected ("to avoid browser initialization races") and adds its automation switches (among them `--use-mock-keychain`, `--password-store=basic`). Most likely cause: a startup race or a macOS Keychain access of the un-deferred app; not yet confirmed by an experiment. The round-4 diagnostics also cut Playwright's message to its first line, which discarded its "Call log" | Default launch without `executablePath` (Playwright loader); old configuration kept only as `PHANTOM_STUDIO_E2E_LAUNCH_MODE=explicit-executable` for the A/B experiment; Chromium file logging off by default (`PHANTOM_STUDIO_E2E_CHROMIUM_LOG=1` to enable); full Playwright call log kept in diagnostics |
| 6 (human) | `6efac08` | 24/24 PASS (launch fix effective); visual 88/100, NOT YET FINAL ACCEPTED | Visual: narrow workflow labels overlap; Evidence key facts below the fold; scenery behind text/buttons and a see-through draft bar. See [visual-review.md](visual-review.md) round 3 | Final focused UI batch: vertical step checklist in narrow frames, Evidence summary on the panel header line, dimmed scenery, opaque buttons and draft bar, larger scroll padding. Assertions added to G-05, G-12, G-15 (still 24 cases; one more screenshot, `narrow-target-focus.png`) |

No human run after run 6 is recorded here. The suite has **not** been run at the current HEAD: Generate / Compare
(HD-0023 T4) and the Evidence-origin display (Product Completion WP-1) were added later and are covered by unit and
component tests only. No check of a REAL_LOCAL bundle in a launched Studio is recorded.

**Current HEAD (WP-4, `prep-policy.json` phase `product-completion-wp4-gui-e2e-demo-validation`): NOT_RUN.** The suite
now has 27 tests (28 launches) after WP-5 Phase 5 (Phase 2–4: 26, human-run 26/26 PASS on 2026-12-01; Phase 5:
human-run 27/27 PASS on 2026-12-01, G-23 included, see "WP-5 Phase 5 human run" below). Expectations
changed since run 6 and not yet run: G-01 (ten preload functions), G-04 (HD-0023 T4), and the assertions added to G-05,
G-12 and G-15 after run 6. A run 7 is recorded here only from the human's reported results.

Loopback observation during Step 4 (WP-4 limited loopback exception). In a second terminal, while the suite runs:

```sh
until pgrep -f 'playwright test -c test/e2e/playwright.config.ts' >/dev/null; do sleep 0.2; done; while pgrep -f 'playwright test -c test/e2e/playwright.config.ts' >/dev/null; do date +%T; lsof -nP -a -i -c Electron; for p in $(pgrep -f 'playwright test -c test/e2e/playwright.config.ts'); do for c in "$p" $(pgrep -P "$p"); do lsof -nP -a -i -p "$c"; done; done; sleep 1; done > "$PHANTOM_STUDIO_E2E_WORKSPACE/net-observe.log" 2>&1; echo "observer exit=$?"
```

Start it before or right after starting Step 4 (it waits for the Playwright runner and ends when the runner ends; the
second terminal needs the same `PHANTOM_STUDIO_E2E_WORKSPACE` exported). It covers Electron and its helpers,
the Playwright runner and its direct children (the worker); a process it does not match is not observed. Afterwards,
`grep -E 'TCP|UDP' "$PHANTOM_STUDIO_E2E_WORKSPACE/net-observe.log" | grep -vE '127\.0\.0\.1|\[::1\]'` must print
nothing. Any other address, a `*:` (all-interfaces) listener or any UDP socket means stop and report. The observer
samples once per second: a connection it did not see is NOT_VERIFIED, not "no traffic". DNS lookups go through the
system resolver and are not visible to `lsof` (NOT_VERIFIED). The loopback exception is a procedural record, not an
OS-level network control.

## Launch diagnostic experiment (round 5)

Fresh workspace for each arm. `DEBUG=pw:browser` prints Playwright's launch log (each Electron stderr line it reads)
to the terminal; save it with `2>&1 | tee`.

```sh
cd apps/studio && node scripts/build.mjs
# A: configuration of rounds 1–5 (executablePath, no Playwright loader)
node test/e2e/prepare-workspace.ts            # export PHANTOM_STUDIO_E2E_WORKSPACE=<path>
PHANTOM_STUDIO_E2E_LAUNCH_MODE=explicit-executable DEBUG=pw:browser \
  npx --no-install playwright test -c test/e2e/playwright.config.ts -g "G-01|G-02|G-03 screen renders" --repeat-each=2 2>&1 | tee "$PHANTOM_STUDIO_E2E_WORKSPACE/A.log"
# B: new default (Playwright loader)
node test/e2e/prepare-workspace.ts            # export PHANTOM_STUDIO_E2E_WORKSPACE=<new path>
DEBUG=pw:browser \
  npx --no-install playwright test -c test/e2e/playwright.config.ts -g "G-01|G-02|G-03 screen renders" --repeat-each=2 2>&1 | tee "$PHANTOM_STUDIO_E2E_WORKSPACE/B.log"
```

Each arm: 18 tests (9 × 2), 18 fresh profiles. Return both summaries, both logs, both `playwright-output/` trees.
Also report whether macOS showed a Keychain dialog ("Electron wants to use … Safe Storage") during A or B.

## Step 5 — Screenshot collection

Produced by step 4 in `$PHANTOM_STUDIO_E2E_WORKSPACE/screenshots`:
`normal-{prepare,studio-not-run,evidence-empty,settings}.png`, `normal-prepare-tools.png`, `normal-compare-generated.png`,
`normal-studio-{pass,fail,unverified,rejected}.png`, `normal-evidence-{pass,share}.png`, `normal-target-errors.png`,
`normal-settings-130-reduced.png`, `narrow-{studio-pass,evidence,prepare,settings,target-focus,compare-generated}.png`,
`narrow-studio-art-{pass,fail,unverified,rejected}.png` (WP-5 Phase 2–4: 24 files).

The screenshots stay outside the repository. Leave them in the workspace, or copy them into a new folder that
`mktemp -d` creates for this run (it never reuses an existing folder, so nothing is overwritten):

```sh
REVIEW="$(mktemp -d "${TMPDIR:-/tmp}/phantom-review-screenshots.XXXXXX")" && cp "$PHANTOM_STUDIO_E2E_WORKSPACE"/screenshots/*.png "$REVIEW"/ && ls "$REVIEW" | wc -l && echo "REVIEW=$REVIEW"
```

Do not copy them into `apps/studio/review-screenshots/` or anywhere else in the working tree: that folder holds earlier
review screenshots that are untracked and protected (WP-5), and a copy with the same file names would overwrite them.
Moving a reviewed set into the repository is a separate human decision.

## WP-5 run record and evidence classes

Classes: HUMAN_REPORTED (run and reported by the human; the agent did not run it), KIRO_VERIFIED (run by the agent with
an allowed command), STATIC_ANALYSIS, MEASURED (a number without a pass/fail threshold), NOT_RUN, NOT_PROVEN, BLOCKED.

| Item | Class | Result |
|---|---|---|
| Vitest (WP-5 Phase 2–5 tree) | HUMAN_REPORTED | 467 / 467 PASS (2026-12-01, Node v26.8.1, HEAD 1ce865a + uncommitted WP-5 tree) |
| Studio build and verify-build | HUMAN_REPORTED | PASS |
| GUI E2E | HUMAN_REPORTED | 26 / 26 PASS; G-18 also PASS alone; G-05 and G-15 PASS |
| Loopback observation | HUMAN_REPORTED | 2026-12-01 13:43:18–13:47:00 PST, lsof about every 5 s: Electron TCP LISTEN on 127.0.0.1 only; no non-loopback listener observed |
| No outbound connection | NOT_PROVEN | 5 s sampling can miss short connections; the exception is procedural, not OS-level control |
| Policy check, type checks, git diff checks | KIRO_VERIFIED | PREP_STATIC_OK; tsc electron / renderer / e2e exit 0; git diff --check and --cached --check exit 0 |
| Copies equal originals (six PNGs) | KIRO_VERIFIED | cmp, byte-identical |
| Screenshots of the 26-test run (24 files) | KIRO_VERIFIED (mechanical) | all 24 expected names present; normal 2880 × 1782, narrow 2048 × 1360 (device pixels) |
| Screenshot visual review (Phase 2–4) | NOT_PROVEN | needs the human review |
| Character halo on #160B26 | NOT_PROVEN | needs the human review; see "Character frame" below |
| Reduced Motion | HUMAN_REPORTED (Phase 5 run below) | unit tests (studio.test.tsx) and G-23 added in WP-5 Phase 5; Phase 2–4 rows above were before they existed |
| AC-P3 open-to-decoded time, AC-P5 memory | MEASURED (Phase 5 run below) | no threshold (U-4 undecided), so no PASS / FAIL |
| AC-P4 frame size while a character loads | HUMAN_REPORTED (Phase 5 run below) | 8 / 8 PASS |
| ReferencePanel shows "Bundle refused" for bundle_read_failed | BLOCKED | known defect; ReferencePanel.tsx is outside the WP-5 allowlist |

G-18 root cause (WP-5 Phase 5): the visually hidden full digest of `<Digest>` (`position: absolute`) inside a scrolling
table was positioned against the enclosing panel, because `.table-wrap` had no `position`; it escaped the table's
clipping and widened main by 52 px at 1440 px. Fixed with `.table-wrap { position: relative }`, with a static
regression test in `test/static/boundary.test.ts`.

### WP-5 Phase 5 human run (2026-12-01)

The rows of the table above for Vitest 467 and E2E 26/26 are the Phase 2–4 run; they stay as they were. This run is
the Phase 5 tree (Reduced Motion unit tests and G-23 added; ReferencePanel unchanged).

| Item | Class | Result |
|---|---|---|
| Vitest | HUMAN_REPORTED | 469 / 469 PASS |
| GUI E2E | HUMAN_REPORTED | 27 / 27 PASS (workspace log: `27 passed (56.1s)`), G-23 PASS (focused: `1 passed (8.1s)`) |
| AC-P4 frame size while a character loads | HUMAN_REPORTED | 8 / 8 PASS (frame height within ±1 px) |
| AC-P3 open-to-decoded time | MEASURED | 8 runs, Reduced Motion emulated: min 116.3 ms, median 199.95 ms, max 236.3 ms, mean 181.7 ms. No threshold (U-4), so neither PASS nor FAIL |
| AC-P5 working set | MEASURED | start 491088 KiB, end 668912 KiB, delta 177824 KiB (all Electron processes). No threshold (U-4) |
| Screenshots (24 files) | KIRO_VERIFIED (mechanical) | 24 expected names present in the run workspace; set digest (`shasum -a 256 screenshots/*.png \| shasum -a 256`) `717ebcedfdbb229ad2b45f46a131732c31a390580fcb9575dc46860dbd47653e` |
| Screenshot visual review | NOT_PROVEN | needs the human review; agent notes in [visual-review.md](visual-review.md) round 4 |
| Measurements on another machine or a packaged app | NOT_RUN | the numbers above are one development machine, unpackaged, emulated Reduced Motion |
| Round-4 layout fixes after this run (`layout.css`, `components.css`, `screens.css`, `EvidenceScreen.tsx`, 4 tests) | see next table | the results above are for the tree before these fixes |

The AC-P3 and AC-P5 numbers were read by the agent from the run workspace's `e2e-full.log` (block
`AC_P3_P5_MEASUREMENTS`); they are the human's run, not an agent run.

### WP-5 round-4 human run (2026-12-01)

The tree with the round-4 layout fixes ([visual-review.md](visual-review.md) round 4). The Phase 5 table above stays
as it was; the closure run below supersedes this table.

| Item | Class | Result |
|---|---|---|
| Vitest | HUMAN_REPORTED | 473 / 473 PASS |
| Studio build and verify-build | HUMAN_REPORTED | PASS |
| GUI E2E | HUMAN_REPORTED | 27 / 27 PASS; G-18 PASS; G-23 PASS |
| AC-P4 frame size while a character loads | HUMAN_REPORTED | 8 / 8 stable |
| AC-P3 open-to-decoded time | MEASURED (HUMAN_REPORTED) | median 166.35 ms. No threshold (U-4) |
| AC-P5 working set | MEASURED (HUMAN_REPORTED) | +162688 KiB. No threshold (U-4) |
| Screenshots (24 files) | KIRO_VERIFIED (mechanical) | written 16:09–16:10 PST into the same workspace as the Phase 5 run (overwritten); set digest `7b3627b21dae17c1e11701568ea0d7a534a8d192357d0930c44bdbdeae1d46f7` |
| Screenshot visual review | agent review, not human acceptance | 19 of 24 looked at, round-4 defects gone; see [visual-review.md](visual-review.md) round 5 |
| Run log of this run | NOT_PROVEN by the agent | the workspace's `e2e-full.log` and `g23.log` are from the earlier run (14:21–14:24 PST; medians 199.95 ms and 182.1 ms), so the agent could not read the AC-P3 / AC-P5 numbers above from a file; they are the human's report |
| Change to the G-03 screenshot step after this run (`test/e2e/studio.e2e.ts`) | NOT_RUN | the NOT RUN screenshot is now taken after the character has decoded and finished its arrival; tsc e2e exit 0 |
| WP5-CLOSURE-AMENDMENT-20261201 changes (`ReferencePanel.tsx` ERROR title, one new test in `studio.test.tsx`) | NOT_RUN | expected Vitest 474; build and GUI E2E 27 need a new human run; tsc renderer exit 0 |

Character frame (STATIC_ANALYSIS): in the WP-5 run the FAIL character shows a faint rectangle around it. The
approved PNGs are unchanged and have no haze on their outer edge (outer 2 % ring: alpha 0 almost everywhere; maximum
edge alpha 1 to 5 of 255); the new state characters reach closer to their edges than the PASS artwork (non-zero alpha
in the outer ring 1.2 to 3.9 % against 0.1 %). Whether the rectangle comes from the radial glow behind the image or the
`drop-shadow` filter on it is not established; it is a human visual decision, not a measured defect.

### WP-5 closure human run (2026-12-01, latest)

The tree with the round-4 fixes, the G-03 screenshot timing change and WP5-CLOSURE-AMENDMENT-20261201
(`ReferencePanel.tsx` ERROR title and its test). The tables above stay as they were; this table is the latest evidence.
All bundles are synthetic: this is not measured or REAL_OS evidence. Generate runs only from source (development build).

| Item | Class | Result |
|---|---|---|
| Vitest | HUMAN_REPORTED | 474 / 474 PASS |
| Studio build and verify-build | HUMAN_REPORTED | PASS (`PHANTOM_STUDIO_BUILD_OK`, `PHANTOM_STUDIO_BUILD_VERIFY_OK`) |
| GUI E2E | HUMAN_REPORTED; log read by the agent | `e2e-full.log`: `27 passed (56.9s)`, 27 ✓, 0 ✘; G-18 ✓, G-23 ✓ |
| AC-P4 frame size while a character loads | HUMAN_REPORTED; log read by the agent | 8 / 8 samples (2 rounds × PASS, FAIL, UNVERIFIED, REJECTED): layout-shift score 0, frame height 260 → 260 |
| AC-P3 open-to-decoded time | MEASURED (human run) | median 185.8 ms (min 127.2, max 226.3, 8 runs, emulated Reduced Motion). No threshold (U-4): not a PASS |
| AC-P5 working set | MEASURED (human run) | +160672 KiB (489008 → 649680 KiB). No threshold (U-4): not a PASS |
| Screenshots (24 files) | KIRO_VERIFIED (mechanical) | written 19:49:42–19:50:31 local time, log 19:50:33; set digest `f454c1ab1ad437d6c0a10f004c06afcdead1d1ba8a3719407d0af49035528e26` |
| Worktree correspondence | KIRO_VERIFIED (file times only) | no file under `apps/studio/src`, `apps/studio/test`, `apps/studio/scripts`, `tools/prep` or `prep-policy.json` is newer than the log. File times do not prove which tree was run |
| ReferencePanel ERROR title (`bundle_read_failed`) | HUMAN_REPORTED (Vitest) | fixed; covered by the new test in `studio.test.tsx`; not in a screenshot |
| NOT RUN character in `normal-studio-not-run.png` | agent visual review | visible (see [visual-review.md](visual-review.md) round 6) |
| Screenshot visual review | agent review, not human acceptance | 8 of 24 looked at in this run; see round 6 |
| Human visual acceptance | HUMAN_REPORTED (human decision, 2026-12-01) | **24 / 24 VISUAL ACCEPTED** for the set `f454c1ab…` of this run: no serious display defect. The known P2 limits (round 6: info notification kept on Prepare / Settings in the narrow window; scroll bar inside the Verification panel) are accepted; no new UI change requested |

The AC-P3 to AC-P5 values were read by the agent from the block `AC_P3_P5_MEASUREMENTS` in this run's `e2e-full.log`
and match the human's report.

Final Vitest run on the current tree (human, 2026-12-01, `npx --no-install vitest run` in `apps/studio` with
`pipefail`; log read by the agent):

| Item | Class | Result |
|---|---|---|
| Vitest | HUMAN_REPORTED; log read by the agent | `Test Files 23 passed (23)`, `Tests 474 passed (474)`, start 20:30:55, log written 20:31:02 |
| Tree correspondence | KIRO_VERIFIED (file times) | no file under `apps/studio/src`, `test`, `scripts`, `docs`, the READMEs, `tools/prep` or `prep-policy.json` is newer than the log. The human visual acceptance text was written into this file and `visual-review.md` at 20:30:59, during the run |
| Effect of that edit on the run | STATIC_ANALYSIS | the only Vitest test that reads these documents (`assets-package.test.ts`, "no document refers to the retired ESM entry") has no match in the current files; the edit is text only |

**WP-5 status: CLOSED (2026-12-01).** Basis: Vitest 474 / 474 on the current tree, Studio build and verify-build PASS
(HUMAN_REPORTED), GUI E2E 27 / 27 with G-18 and G-23 (log read), AC-P4 8 / 8, human visual acceptance 24 / 24.
AC-P3 and AC-P5 stay MEASURED without a threshold (U-4), not PASS. All results are synthetic; nothing is REAL_OS or
measured verification. Still open outside WP-5: the commit and publication (human), and the NOT_PROVEN items above
(fresh clone, Electron download, packaged app).

Release baseline commits (human-approved "WP-5 Release Baseline Human Decision", 2026-12-01, local branch
`review/stage2b-wp6-4b1` over `1ce865a`, not pushed): `5b49ab0` Policy migration, `234f791` reference artwork and
provenance, `bdd4608` Studio implementation and tests, then the documentation commit that contains this paragraph.
The committed files are the ones of the tested tree: the Vitest, build, E2E and visual results above apply to them;
only this paragraph was added after those runs.

### Clean source human run (release candidate `46542b1`, 2026-12-02)

The maintainer extracted `git archive 46542b1` into a separate temporary directory (a clean source tree with no
`node_modules`, `dist` or untracked files) and ran the Judge Quick Start there. This is **not** a clone of the public
GitHub repository: no public repository exists yet, so a public clone is NOT_RUN.

| Item | Class | Result |
|---|---|---|
| `npm ci --ignore-scripts` | HUMAN_VERIFIED | succeeded |
| Electron install and Studio launch | HUMAN_VERIFIED | succeeded |
| Prepare → Sample phantom → Generate phantom | HUMAN_VERIFIED | `GENERATED · NOT RUN` |
| baseline bundle | HUMAN_VERIFIED | PASS · SYNTHETIC |
| mocked-phantom bundle | HUMAN_VERIFIED | FAIL, as expected |
| tampered bundle | HUMAN_VERIFIED | REJECTED, as expected |
| Re-verify from disk | HUMAN_VERIFIED | as expected |
| Vitest in the clean tree | HUMAN_VERIFIED | 474 / 474, 23 / 23 files, 22.12 s |
| Run logs, exit codes, Node.js version, machine | NOT_PROVEN by the agent | reported by the human as results; no log was given to the agent |
| Clone of the public GitHub repository | NOT_RUN | the repository has not been created |
| Electron fetching a missing binary on first start | NOT_VERIFIED | the run used the explicit install step |
| GUI E2E, build check and visual review in the clean tree | NOT_RUN | the 27 / 27 E2E and 24 / 24 visual results above are from the maintainer's working copy |
| Packaged app, another Mac, Intel Mac | NOT_RUN | |

All bundles are synthetic: PASS is the Verifier's result on a hand-written fixture, not a real-environment result.

### Public clone human run (public repository, commit `295c501`, 2026-12-02)

Separate from the clean source run above. The maintainer cloned the public repository
`https://github.com/nobu-13/phantom-repro-kiroween-2026` anonymously at commit
`295c50124e508f6fb18e5d8a48e1d2700801ab5c` (exported from `3677d05`; only README lines 93–94 differ) and ran the
checks below. The agent received the results as a report, not as a log.

| Item | Class | Result |
|---|---|---|
| Anonymous clone | HUMAN_VERIFIED | succeeded |
| `npm ci --ignore-scripts` | HUMAN_VERIFIED | succeeded |
| Electron install | HUMAN_VERIFIED | succeeded |
| CLI: baseline | HUMAN_VERIFIED | PASS, as expected |
| CLI: mocked-phantom | HUMAN_VERIFIED | FAIL `target_was_mocked`, as expected |
| CLI: tampered-sha | HUMAN_VERIFIED | REJECTED `bundle_file_sha256_mismatch`, as expected |
| Vitest | HUMAN_VERIFIED | 474 / 474, 23 / 23 files, 22.46 s |
| Studio build and build check | HUMAN_VERIFIED | `PHANTOM_STUDIO_BUILD_OK`, `PHANTOM_STUDIO_BUILD_VERIFY_OK` |
| Summary line of the maintainer's script | HUMAN_VERIFIED | `PUBLIC CLONE TESTS PASSED` shown |
| Studio GUI: Generate, PASS, FAIL, REJECTED, Re-verify from disk | **NOT_PROVEN** | Electron was started, but this run has no visual result for the five operations; not PUBLIC_CLONE_GUI_HUMAN_VERIFIED until the maintainer reports it |
| Exit codes, Node.js version, machine | NOT_PROVEN by the agent | not in the report |
| `npm audit` | open | 9 advisories (1 critical, 2 high, 6 moderate), all in development dependencies; production-only audit 0 (saved `npm audit` results dated 2026-12-02 08:33 PST); not fixed |

The GUI results from the clean source run above (`46542b1`) are not carried over to this run.

## Step 6 — Application exit

Playwright closes the app itself (G-17). After a manual launch (step 3), quit with Cmd+Q. Check that no process is
left: `pgrep -fl "Electron.*apps/studio"` should print nothing.

## Step 7 — Result inspection

1. Return the Playwright summary line, failures (test id and assertion message) and the step 1 marker lines.
2. Provide the screenshots (step 5). The agent then compares them with
   `docs/design/references/phantom-studio-approved.png` using the visual criteria below and records findings.
3. When done: `rm -rf "$PHANTOM_STUDIO_E2E_WORKSPACE"` (only that directory).

## Visual acceptance criteria (judged on the screenshots, not assumed)

| ID | Criterion |
|---|---|
| V-01 | Phantom character complete: face, hair, cape, bat wings, purple glow and mist; no border, white halo or clipping |
| V-02 | Wizard Jack-o'-lantern only in `normal-studio-pass.png` (and nowhere else), with SYNTHETIC / NOT REAL_OS VERIFIED |
| V-03 | Gothic Halloween theme: display heading font, gold panel frames, purple/orange palette, moon, castle, bats, webs, fog |
| V-04 | Layout follows the reference: navigation left, reference panel left, phantom centre, verification right, Evidence bottom |
| V-05 | Text readable on opaque panels at 100 % and 130 %; focus ring visible where focused |
| V-06 | FAIL / UNVERIFIED / REJECTED show the seal, status text and reason code; no success cue |
| V-07 | Disabled actions show a lock and reason; nothing implies a run, materialization or observation happened |
| V-08 | Narrow screenshots: collapsed icon sidebar, Studio grid reflowed, no cut-off panels or buttons |
| V-09 | All seven screens present |

Fidelity to the approved composite is reported per criterion after review. It is not claimed before.

## Packaging gate (after GUI acceptance; separate decision)

```sh
cd apps/studio
node scripts/build.mjs && node scripts/verify-build.mjs
npx --no-install electron-builder --mac --config electron-builder.json --publish never
npx --no-install electron-fuses read --app "release/mac-arm64/Phantom Studio.app"
npx --no-install asar list "release/mac-arm64/Phantom Studio.app/Contents/Resources/app.asar"   # @electron/asar 3.4.1 CLI (lockfile)
```

Inspect: the app launches (`open "release/mac-arm64/Phantom Studio.app"`; Gatekeeper warns because it is unsigned —
use right-click > Open once, do not disable Gatekeeper globally); fuses as configured; `app.asar` contains only
`dist/**` and `package.json` (no `node_modules`, no sources, no tests); LICENSE / LICENSES.chromium.html present
in the bundle; no unexpected executables besides Electron's own helpers; no outbound connections during use
(e.g. `nettop -p <pid>` or an application firewall); the same G-03 / G-05 / G-10 checks by hand. Playwright
cannot drive the packaged app: the fuse `EnableNodeCliInspectArguments=false` blocks the inspector it needs, which
is the intended hardening. Packaged settings go to `~/Library/Application Support/Phantom Studio` (the test
switch is refused in packaged builds).
