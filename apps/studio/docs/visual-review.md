# Phantom Studio visual review

Benchmark: `docs/design/references/phantom-studio-approved.png`. Fidelity is judged on real screenshots only.

## Round 1 — screenshots of `bed94a3` (human GUI run, 24/24 E2E PASS; visual NOT ACCEPTED)

Reviewed locally from the human's workspace (18 PNGs, 1440 × 900 at 2×, 1024 × 680 at 2×; copied to the untracked
`apps/studio/review-screenshots/before-bed94a3/`).

| ID | Finding | Root cause (code) |
|---|---|---|
| R1-01 | Phantom Studio: Reference and Verification panels start at ~⅓ of the height; the phantom is pushed to the bottom edge; the Evidence summary is completely below the fold | Title + two-line subtitle + a two-row action area where every disabled action printed its reason under the button (`Button` inline reasons, `.button-reason`); grid rows grew with panel content (`.studio__grid` with `align-items: stretch`, no row height) and the centre used `justify-content: flex-end` |
| R1-02 | Subtitle and action buttons run over the moon and castle | Moon at viewBox x 1030 / castle at x 600–1020 sat behind the header text; header had no width limit |
| R1-03 | Evidence labels float over the header (`padding-right: 420px` hack); at narrow width the title is pushed down 48 px | Global absolutely positioned `.topbar` |
| R1-04 | Toasts cover the PASS badge, verdict text, Evidence tables and the draft action bar | `.toast-region { position: fixed; bottom; right }` overlay |
| R1-05 | Draft "Save / Import / Discard" bar covers the Usage options and fields | Sticky `.form-actions` without scroll padding |
| R1-06 | Narrow Studio: the phantom takes the whole first row; Reference and Verification are below the fold | `@media (max-width: 1280px)` moved the centre to a full-width first row |
| R1-07 | Evidence: header crowded (labels, re-verify, export + 3-line reason); "Evidence refs" column clipped at narrow width; Missing-evidence panel below the fold | Disabled reason inline; `minmax(380px, 1fr)` grid squeezing tables; cells wrapping |
| R1-08 | Home: phantom small with large empty areas | Image `max-height: 420px` centred in a tall column |

## Changes in this batch

| Area | Change |
|---|---|
| Headers | `ScreenHeader` carries the evidence labels on the right, in flow; title size `clamp()`; one-line subtitle; text column limited so it stays left of the moon |
| Studio | Fixed-height three-column row (`--studio-top: clamp(330px, 100vh − 448px, 640px)`), panels scroll inside (keyboard-focusable), phantom fills its cell, verification art bounded by the row, compact Evidence summary (tab content max 200 px, scrolls) |
| Disabled actions | `Button reasonMode="compact"`: lock icon, tooltip, reason kept as the accessible description; `LockedActions` groups them with one "Why are these unavailable?" disclosure |
| Narrow (≤ 1180 px) | Three columns kept with smaller padding and art; one column only below 900 px (below the window minimum) |
| Notifications | In-flow dock below the content (max 120 px, scrolls); Escape dismisses the focused notification |
| Forms | `scroll-padding-bottom: 112px` when a sticky action bar exists; focused fields scroll above it |
| Evidence | Status strip (Verifier status, counts, labels, re-verify, locked export); tables keep short cells on one line and wrap only free text; two columns only when each is ≥ 460 px; per-axis evidence-reference disclosure (new `AxisView.evidenceRefs`, copied from the report); expandable digests |
| Home | Larger phantom with glow, compact entry cards |
| Scenery | Moon and castle moved above the centre column (behind the phantom, as in the benchmark), dimmer castle, bats regrouped |

Unchanged: approved PNGs (byte-identical), status contract, IPC, CSP, sandbox, file access.

## Round 2 — after screenshots

NOT_RUN. Needs the human GUI run (commands in [gui-acceptance.md](gui-acceptance.md), steps 1–5). The E2E suite now
also checks layout facts in the real window: four Studio areas above the fold at 1440 × 900 and the notification
dock overlapping none of them (G-05), three columns and no header collision at 1024 × 680 (G-15), focused fields
never under the sticky bar (G-12), the reason disclosure opens with the keyboard (G-04).

## Round 3 — screenshots of `6efac08` (human GUI run, 24/24 E2E PASS; visual 88/100, NOT YET FINAL ACCEPTED)

| Finding | Root cause | Change |
|---|---|---|
| P0: at 1024 × 680 the labels Prepare … Verify overlap (`narrow-studio-pass.png`; also touching at 1440) | Five equal columns in the ~270–320 px centre column give ~50–60 px per step; "Materialize" needs ~80 px (~105 px at 130 %). The labels had no wrapping or clipping rule, so they ran into each other | `WorkflowStepper` sits in a `.stepper-frame` size container. Below 600 px frame width the steps are a vertical checklist (dot, label, state per row, vertical connector). Labels, `data-state` and state texts are unchanged |
| P1: Evidence verdict and trial counts below the fold at 1440 × 900 | They were only in the Overview tab, under the bundle file list and the tab bar | `EvidenceSummary` on the Evidence panel header line: Verifier verdict (copied from `overallVerdict`, with the bundle's SYNTHETIC label), recorded trials `(fixture)`, executed `0`. Withheld while re-verifying. Not shown for no bundle or a refused bundle. Full details stay in the tabs and the Evidence screen |
| P1: moon, castle and bats behind the subtitle and action buttons; draft bar shows the form through it | Ghost buttons and the locked-actions disclosure had a transparent background; the backdrop moon/castle were at full strength; the bar was 97 % opaque with no edge; `scroll-padding-top` was 16 px, so a field focused from below could leave its label above the visible area | Opaque surfaces for ghost buttons, the disclosure and the draft bar (plus a soft top shadow); moon, glow, castle, windows, bats, tree and lantern dimmed (SVG only; approved PNGs unchanged, SHA-256 checked); `scroll-padding-top: 72px`, `scroll-padding-bottom: 136px` with the bar |

Regression checks: G-15 and G-05 check that the ten step texts are not clipped and do not overlap, and that
Materialize/Execute/Observe stay "not run"; G-05 and G-15 check that the Evidence summary is on screen,
unobstructed and shows PASS, (SYNTHETIC), Recorded N, Executed 0; G-12 checks field and label against the bar and
the visible content area, forwards and backwards, at 1440 × 900 and 1024 × 680. Component and static tests cover
the same facts without a rendering engine. Round-3 after screenshots: NOT_RUN (human GUI run).

## Round 4 — agent notes on the WP-5 Phase 5 run (human GUI run, 27/27 E2E PASS; visual NOT YET REVIEWED)

Screenshots: the 24 files of the human's 2026-12-01 run, left in its E2E workspace (set digest in
[gui-acceptance.md](gui-acceptance.md), "WP-5 Phase 5 human run"). The agent looked at four of them:
`normal-studio-pass`, `normal-studio-fail`, `normal-evidence-pass`, `narrow-studio-art-fail`, plus pixel samples of
the other three `narrow-studio-art-*` files. The other screenshots were not looked at. These notes are material for
the human's review, not an acceptance.

| Observation | Screenshot | Suggested decision |
|---|---|---|
| Layout matches the target arrangement: phantom in the centre, reference copy left, verdict right, Evidence below; PASS and FAIL are told by text, icon and character, not by colour alone | `normal-studio-pass`, `normal-studio-fail` | Accept, or name what differs |
| A lighter band with a hard top edge behind the verdict character in the narrow frame (all four states, most visible in FAIL) | `narrow-studio-art-{pass,fail,unverified,rejected}` | **Fixed in code, NOT_RUN.** Measured in the screenshots: at x = 1680 device px the colour jumps from 48,28,77 to 61,38,77 between y = 438 and 440 (CSS y = 220, the top of the scrolling panel body); the same jump in the other three states. The added colour is orange in every state (also REJECTED), so it is the image's `drop-shadow` (orange), not the state glow (red or violet). The PNG alpha is clean (FAIL: no low-alpha haze outside the character). Cause: the figure is flush with the top of the scrolling body, which clips the shadow above it. Fix: no filter on `.verification-art__image`; the state glow inside the figure stays. Images unchanged |
| In the FAIL state the page shows a vertical scroll bar and the right column sits about 8 CSS px further left than in PASS (taller Evidence panel with three reason codes) | `normal-studio-fail` vs `normal-studio-pass` | **Fixed in code, NOT_RUN.** `scrollbar-gutter: stable` on `.app__main`: the bar's space is always reserved. Layouts with the bar were already covered by the FAIL / UNVERIFIED runs of G-05 |
| At 1024 × 680 two stacked notifications cover the Evidence panel below its header line; the Verification text is cut and needs scrolling inside the panel | `narrow-studio-art-fail` | **Fixed in code, NOT_RUN.** Below 760 px window height, older info / positive notifications are hidden (they leave after 8 s by themselves); negative and caution notifications are never hidden. DOM, ids and order unchanged. The Verification text still scrolls inside its panel at 680 px (unchanged) |
| The Evidence screen shows SYNTHETIC / NOT REAL_OS VERIFIED twice (page header and summary card) | `normal-evidence-pass` | **Fixed in code, NOT_RUN.** The status strip states the bundle's own labels as one line of text (as the Verification panel does); the pills with their explanation stay in the header |
| The Reference panel still says "Bundle refused" for `bundle_read_failed` | not in a screenshot | Known defect at the time; fixed later by WP5-CLOSURE-AMENDMENT-20261201 (round 6) |

Regression tests added (NOT_RUN by the agent; Vitest is human-run in WP-5): three static checks in
`test/static/boundary.test.ts` (short-window notification rule, scroll-bar gutter, no filter on the verdict
character) and one component test in `test/renderer/layout-components.test.tsx` (labels once in the strip). The
rendered result needs a new human GUI run and screenshots.

## Round 5 — agent review of the round-4 run (human GUI run, 27/27 E2E PASS; visual NOT YET HUMAN-ACCEPTED)

Screenshots: the 24 files of the human's round-4 run (16:09–16:10 PST; set digest in
[gui-acceptance.md](gui-acceptance.md)). Looked at (19): `normal-studio-{pass,fail,unverified,rejected,not-run}`,
`normal-evidence-{pass,share,empty}`, `normal-prepare`, `normal-prepare-tools`, `normal-compare-generated`,
`normal-target-errors`, `normal-settings-130-reduced`, `narrow-studio-pass`, `narrow-studio-art-{fail,unverified,rejected}`,
`narrow-evidence`, `narrow-target-focus`. Pixel samples only: `narrow-studio-art-pass`. Not looked at (4):
`narrow-compare-generated`, `narrow-prepare`, `narrow-settings`, `normal-settings`.

| Round-4 item | Result in the screenshots |
|---|---|
| Band behind the verdict character | Gone. At x = 1680 device px, y = 430–450 the background is flat (48,28,76 → 47,28,75) in PASS, FAIL, UNVERIFIED and REJECTED, where round 4 had a jump to 61–72 at y = 440 |
| Layout moving with the scroll bar | Gone. PASS and FAIL differ in rows 66 and 270 only from x ≈ 2863 (the reserved gutter, where the FAIL scroll thumb is drawn); the columns are at the same place |
| Notifications covering Evidence at 1024 × 680 | Gone. One notification is shown; the Evidence header line with verdict, Recorded and Executed is visible in all narrow states. The negative notification of REJECTED is shown |
| Duplicated labels on Evidence | Gone. The strip shows `SYNTHETIC · NOT REAL_OS VERIFIED` as one text line; the pills are only in the header |
| PASS / FAIL / UNVERIFIED / REJECTED | Character, seal with icon and text, summary sentence and reason codes agree in every state; no colour-only signal |

| Remaining finding | Severity | Condition | Smallest change |
|---|---|---|---|
| `normal-studio-not-run.png` shows the empty violet glow without the NOT RUN character | Low (screenshot, probably not the app) | G-03 "screen renders: Phantom Studio" takes the picture as soon as the Verification panel is visible; the character starts at opacity 0 (520 ms arrival) and may not have decoded. G-03 "NOT RUN without a bundle" checks that the art is there | Done in `test/e2e/studio.e2e.ts` (NOT_RUN): wait for the art, `decode()` and the arrival animation before that screenshot. If the new screenshot still has no character, it is an app defect |
| At 1024 × 680 the Verification summary sentence is cut at the panel bottom ("…in this synthetic") | Low | Narrow window; the panel scrolls (keyboard-focusable) | None required; optional: smaller character height in short windows |
| Reference panel title "Bundle refused" for `bundle_read_failed` | Medium | Only for an internal read failure (not in the screenshots) | Fixed by WP5-CLOSURE-AMENDMENT-20261201: the title is "Bundle could not be read" for internal read failures (test in `studio.test.tsx`, Vitest 474 human run) |
| The sticky draft bar of Prepare covers the lower part of the next form card while scrolling | Info | Expected for a sticky bar; G-12 checks that the focused field and its label are never under it | None |

## Round 6 — closure run (agent review, 2026-12-01)

Screenshots of the WP-5 closure human run ([gui-acceptance.md](gui-acceptance.md), "WP-5 closure human run"), set
digest `f454c1ab…`. Agent review, not human acceptance. Looked at (8, as copies reduced to 1400 px):
`normal-studio-not-run`, `normal-studio-fail`, `normal-studio-rejected`, `normal-settings`, `narrow-prepare`,
`narrow-compare-generated`, `narrow-settings`, `narrow-studio-art-pass`. Pixel samples only: none. Not looked at in
this run (16): `normal-studio-{pass,unverified}`, `normal-evidence-{pass,share,empty}`, `normal-prepare`,
`normal-prepare-tools`, `normal-compare-generated`, `normal-target-errors`, `normal-settings-130-reduced`,
`narrow-studio-pass`, `narrow-studio-art-{fail,unverified,rejected}`, `narrow-evidence`, `narrow-target-focus`
(those names were looked at in round 5 on the round-4 run, not on this run).

| Item | Result |
|---|---|
| NOT RUN character (`normal-studio-not-run`) | Visible: the NOT RUN character, the seal, the "NOT RUN" chip and the sentence "This is not a Verifier verdict"; the round-5 finding is closed |
| FAIL / REJECTED (normal) | Character, seal, chip and summary agree; FAIL lists three `target_was_mocked` reason codes; REJECTED shows "Bundle refused" with `bundle_file_sha256_mismatch` (a reader refusal, correctly not titled as a read failure) |
| PASS (narrow) | Character, seal, chip, Evidence header line (verdict, Recorded 24 fixture, Executed 0) visible above the notification; no band behind the character |
| Prepare, Sample phantom (narrow) | Three tools with Input / Process / Output / Limits; after Generate: `GENERATED · NOT RUN` and "NOT RUN · no verdict" |
| Settings (normal, narrow) | Motion and Display groups readable; nothing cut except below the fold in the narrow window |

| Remaining finding | Severity | Condition | Smallest change |
|---|---|---|---|
| The info notification "Opened baseline. Verifier result: PASS (SYNTHETIC)." is still shown on Prepare and Settings after leaving Phantom Studio | Low (cosmetic) | Narrow window, notification from an earlier step of the same session; it can be dismissed and covers only the bottom row | None required; optional: let info notifications expire or clear them on screen change (product change, needs approval) |
| A thin scroll bar inside the Verification panel in the normal window (NOT RUN, FAIL, REJECTED) | Info | The panel scrolls to its summary sentence | None |

Human visual acceptance (2026-12-01): the human looked at the 24 screenshots of this run and accepted them,
**24 / 24 VISUAL ACCEPTED**, with no serious display defect. The two findings above are accepted as known P2 limits;
no new UI change is requested. This is the human's decision recorded by the agent, not an agent judgement.

## Known remaining differences to the benchmark (expected, pending review)

- An action row exists under the title (real controls; the benchmark has none).
- Locked actions are shown as dimmed buttons with a lock plus a reasons disclosure.
- Sample texts of the benchmark (`linux/amd64 (container)`, `status SUCCESS`, `trace.strace`, `24 (planned)` as
  executed) are replaced by real bundle data or honest empty states.
- Navigation logo text `PHANTOM REPRO` (human decision pending).
- The Evidence details (files, tabs) may extend below the fold at 900 px height while a notification is shown;
  the summary line (verdict, recorded, executed) stays on screen.
