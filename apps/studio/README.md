# Phantom Studio

> **SYNTHETIC | NOT REAL_OS VERIFIED.** Phantom Studio is the Electron + React desktop client of PHANTOM REPRO.
> It opens Evidence Bundles made by [`packages/synthetic-cli`](../../packages/synthetic-cli/README.md), re-verifies them
> with the Verifier, shows the Verifier's result and the bundle's **Evidence origin**, and plans the bundled case
> (Generate / Compare). It runs no application, Runner, process or VM itself, and nothing it shows is a measurement.

Electron launch, Playwright launch tests, screenshots and local packaging are run **only by the human**. Human GUI
runs are recorded in the [GUI acceptance runbook](docs/gui-acceptance.md); the current authorization is the one in
`prep-policy.json` at the repository root.

## What it does

| Action | Real or disabled | How |
|---|---|---|
| Open a bundle | Real | Native folder dialog → main process → `readBundle` (SHA-256, artifact digests, Task A validators, Verifier report regeneration) |
| Show the Evidence origin | Real | `FIXTURE`, `LOCAL_SYNTHETIC_FAKE`, `LOCAL_PROCESS_FAKE_DEPS` or `REAL_LOCAL`, classified in the main process from the fields the reader verified; an unknown origin is refused (REJECTED). Texts come from a closed vocabulary (`src/shared/bundle-view.ts` `ORIGIN_PRESENTATION`), never from free manifest text |
| Re-verify from disk | Real | Re-reads the same folder; the Verifier regenerates the report again |
| Show PASS / FAIL / UNVERIFIED | Real | Copied from the Verifier's `overallVerdict`; REJECTED = reader refusal (no verdict); NOT_RUN = no bundle |
| Conditions draft (Prepare; formerly Target & Conditions) | Real | Edited in memory; written only by **Save draft as JSON…** through a native save dialog; always `DRAFT_UNVERIFIED` |
| Import a saved draft | Real | Native open dialog; size limit and schema validation in the main process |
| Preferences | Real | `userData/phantom-studio-settings.json` (motion, ambient float, text size, density, contrast, scenery) |
| Generate phantom | Real (development build) | Main process runs the CLI case flow (Case Intake → Phantom Engine → Four-Cell Plan) over the bundled case: P0, P1 = P0 + the same ChangeSet, and the plan. Nothing runs (`NOT_RUN`, no verdict). Disabled in a packaged app: the case data is not packaged |
| Compare before / after | Real after Generate | Shows P0, P1 and the Four-Cell Plan. Not a run and not a verdict |
| Run the four cells, re-run trials | Disabled | Task B Runner not integrated |
| Real OS run, measured verification | Disabled | Not authorized / disabled in the Verifier policy |
| Share package, public summary, approve sharing, export | Disabled | Not authorized |

Every disabled action shows its reason next to it and stays keyboard-focusable.

What Studio shows for each Evidence origin:

| Origin | Recorded / executed | Notes |
|---|---|---|
| `FIXTURE` | "Recorded N (fixture)", "Executed 0" | hand-written fixture values; no process ran |
| `LOCAL_SYNTHETIC_FAKE`, `LOCAL_PROCESS_FAKE_DEPS` | "Executed 0" with the fake port's reason | nothing ran / nothing was placed or started |
| `REAL_LOCAL` | "Recorded N (local run, claim)", "Local run: N observed (claim, not a verdict)" | the bundle records local child processes of the user's account: `NONE_NOT_ISOLATED`, `provenanceAssurance` `claim`, engagement `absent`. Studio ran nothing; the record is not an independent proof |

The Verifier verdict is copied unchanged (a local bundle is always `UNVERIFIED`). The local comparison (`LOCAL_MATCH`
/ `LOCAL_DIFFER` / `LOCAL_INCOMPLETE`) is shown in its own table labelled "not a Verifier verdict", without the PASS
colour or check mark. Materialize / Execute / Observe always stay "not run" in Studio.

## Screens

WP-5: Prepare (conditions draft, sample phantom, verify a synthetic bundle; three separate tools) · Phantom Studio · Evidence (with Share readiness) · Settings (with what this build can do, and About). Before WP-5: Home · Target & Conditions · Phantom Studio · Generate & Compare · Evidence · Share Review · Import / Re-run · Settings.
Inventory and states: [docs/architecture.md](docs/architecture.md#screen-inventory).

## Setup (maintainer's machine)

Dependencies are installed by the human from the lockfile (approved versions are fixed in `prep-policy.json`):

```sh
npm ci --ignore-scripts          # from the repository root
```

Static checks and tests (no Electron launch). Which of them Kiro itself may run is set by the current phase of
`prep-policy.json`; in the WP-5 phase Kiro runs only the Policy checks and the three `tsc` projects, and the human
runs Vitest and the build:

```sh
npx --no-install vitest run --root apps/studio     # unit / component / IPC / a11y / static tests (human in WP-5)
npm run typecheck                                  # includes apps/studio/tsconfig.electron.json and tsconfig.renderer.json
(cd apps/studio && node scripts/build.mjs)         # Vite build of main, preload and renderer into apps/studio/dist (human in WP-5)
(cd apps/studio && npx --no-install tsc -p tsconfig.e2e.json)
```

Commands **only the human runs** (they start Electron or package it) are in the
[GUI acceptance runbook](docs/gui-acceptance.md): build and build verification, synthetic workspace preparation,
manual launch with isolated user data (`--phantom-studio-test-user-data`), Playwright E2E with screenshots, exit,
result inspection, and the separate packaging gate.

Make a fixture bundle to open (from the repository root; the bundles go to a new directory under the OS temporary
directory, not into the repository):

```sh
DEMO="$(mktemp -d "${TMPDIR:-/tmp}/phantom-demo.XXXXXX")"
node packages/synthetic-cli/src/bin.ts run --case candy-counter --out "$DEMO/baseline"
node packages/synthetic-cli/src/bin.ts run --case candy-counter --variant mocked-phantom --out "$DEMO/mocked-phantom"
```

For a demo of Studio on these bundles (Generate & Compare, PASS / FAIL / UNVERIFIED / REJECTED, the Evidence origin
and the disabled actions, launched with isolated user data), follow the [safe demo path](../../docs/safe-demo-path.md).
Its status is NOT_RUN: it is written from the code and tests and has not been rehearsed.

### Three-minute walkthrough (draft, not rehearsed)

Prepared bundles: `baseline` and `mocked-phantom` from the commands above. Every result shown is synthetic.

| Time | Screen | Action | What to point out |
|---|---|---|---|
| 0:00–0:25 | Prepare | Open the screen | The candy-counter conditions draft and the sample phantom; nothing runs |
| 0:25–1:00 | Phantom Studio | Open synthetic bundle → `baseline` | Phantom in the centre, reference copy left, PASS on the right with SYNTHETIC / NOT REAL_OS VERIFIED; Materialize / Execute / Observe stay "not run" |
| 1:00–1:40 | Phantom Studio | Open synthetic bundle → `mocked-phantom` | FAIL with reason codes A1 / A3 / A4 `target_was_mocked`: the phantom replaced the target, so the Verifier refuses it |
| 1:40–2:20 | Evidence | Open full Evidence view | Recorded 24 (fixture), Executed 0; Integrity and Limitations tabs; Share readiness says sharing is not authorized |
| 2:20–2:50 | Settings | What this build can do | Disabled capabilities with their reasons; Reduced Motion and text size |
| 2:50–3:00 | — | — | Close: a verifier-first workflow; real isolated execution is designed but not enabled |

## Verification state

| Check | State |
|---|---|
| Studio Vitest suite | 465 tests PASS in the last agent run on the WP-1 tree (macOS); part of the root `npm test`, which passed 2,259 tests in the maintainer's run on the tree committed as `a3384e2` |
| `npm run typecheck` (incl. Studio) | PASS (agent run on the WP-1 tree) |
| Renderer / main / preload build | PASS in an earlier local build (`PHANTOM_STUDIO_BUILD_OK`); not re-run for the current HEAD; `verify-build.mjs` NOT_RUN by the agent (dist/ is agent-ignored). A local `dist` built from an earlier commit may lack the current texts (`verify-build.mjs` does not check its age): rebuild and check freshness before any GUI run ([safe demo path](../../docs/safe-demo-path.md), Step 4b). BUILD NOT_RUN |
| Electron launch, Playwright E2E, screenshots | Human runs recorded in [gui-acceptance.md](docs/gui-acceptance.md): 24/24 PASS at `bed94a3` and `6efac08`. **Not run at the current HEAD** (Generate / Compare and the Evidence-origin display were added later). WP-5: the human ran Vitest 467/467, the build, verify-build and the GUI E2E 26/26 (all PASS, 2026-12-01; see the WP-5 run record in gui-acceptance.md). WP-5 Phase 5 (G-23 added; 27 tests, 28 launches): the human ran Vitest 469/469 and the GUI E2E 27/27 (all PASS, 2026-12-01; AC-P4 8/8 PASS, AC-P3 / AC-P5 MEASURED without a threshold; see "WP-5 Phase 5 human run" in gui-acceptance.md). Latest, with the round-4 layout fixes: the human ran Vitest 473/473, the build, verify-build and the GUI E2E 27/27 (all PASS, 2026-12-01; AC-P4 8/8 stable; AC-P3 median 166.35 ms and AC-P5 +162688 KiB MEASURED; see "WP-5 round-4 human run" in gui-acceptance.md). Latest, with the WP-5 closure changes (Reference panel ERROR title): the human ran Vitest 474/474, the build, verify-build and the GUI E2E 27/27 (all PASS, 2026-12-01; AC-P4 8/8 with layout shift 0; AC-P3 median 185.8 ms and AC-P5 +160672 KiB MEASURED without a threshold, not a PASS; see "WP-5 closure human run" in gui-acceptance.md). All bundles are synthetic. Generate works only from source. Final Vitest on the current tree 474/474 (human) and human visual acceptance 24/24: WP-5 CLOSED (see gui-acceptance.md) |
| Packaging (.app / zip / dmg), installation | **NOT_RUN** (human-run only) |
| GitHub Actions with Studio tests | **NOT_RUN** for the current commits (not pushed) |
| Pixel match with the approved composite | **NOT_PROVEN**. Visual review of human screenshots: 88/100 at `6efac08`, not final-accepted ([visual-review.md](docs/visual-review.md)) |

## Documents

- [GUI acceptance runbook (human terminal)](docs/gui-acceptance.md)
- [Visual review record](docs/visual-review.md)
- [Requirements traceability (33 acceptance tests)](docs/requirements-traceability.md)
- [Agent boundary incident record](docs/agent-boundary-incident-2026-11-07.md)
- [Architecture, data flow, IPC security model, screen inventory](docs/architecture.md)
- [Security risk register](docs/security-risk-register.md)
- [Dependencies and licenses](docs/dependencies-and-licenses.md)
- [Packaging guide](docs/packaging.md)
- [Known limitations](docs/known-limitations.md)
- [Review checklists: screenshots, demo script, Kiroween readiness](docs/review-checklists.md)
- [Next human gate proposal](docs/next-human-gate.md)
- Asset provenance: [`src/renderer/assets/characters/PROVENANCE.json`](src/renderer/assets/characters/PROVENANCE.json),
  [`docs/design/references/PROVENANCE.md`](../../docs/design/references/PROVENANCE.md)
