# PHANTOM REPRO — Devpost submission draft (Kiroween 2026)

Status: **DRAFT, not submitted.** Written on 2026-12-01 under Human Decision
WP5-RELEASE-COMPLIANCE-AMENDMENT-20261201 for the release baseline `0a502ec`. The maintainer reviews and finalises every
sentence before submission. Statements marked NOT_PROVEN have not been demonstrated.

## Tagline

A phantom double that keeps the bug, not the risk: plan and verify a reproduction without touching the original app.

## Inspiration, problem and audience

Reproducing a bug or checking a dependency update often means running the real application, with its real data and
credentials, in an environment you would rather not change. PHANTOM REPRO explores a different path: build a small
"phantom" double that keeps only the behaviour needed for one question, and let an independent Verifier decide whether
the phantom really matches the reference before anyone trusts it.

The intended audience is developers and maintainers who need to reproduce a bug or compare a change (for example
before and after a dependency update) and who care about keeping generation, verification and sharing approval
separate. We make no claim about real users or adoption.

## What it does today (release baseline `0a502ec`)

| Capability | State |
|---|---|
| **Deterministic Phantom Generation** | Implemented for the one bundled, invented case `candy-counter`. The Phantom Engine (`packages/candidate-generator`) builds P0 from the reference and P1 = P0 + the same ChangeSet, as data. Deterministic, no model, no network. It does not read your own application |
| **Four-Cell Plan** | Implemented. R0 / R1 (reference before and after the change) and P0 / P1 (phantom before and after) are planned as 24 trials. Nothing runs: every trial is `NOT_RUN` and there is no verdict (`GENERATED · NOT RUN`) |
| **Synthetic Evidence Verification** | Implemented. A pure Verifier (`packages/verifier-core`) checks contracts, gates S0–S7 and axes A1–A4 and gives PASS, FAIL or UNVERIFIED. Bundles are re-read and integrity-checked (SHA-256, artifact digests, report regeneration); a changed bundle is REJECTED before any verdict. All evidence is a hand-written synthetic fixture (`SYNTHETIC · NOT REAL_OS VERIFIED`) |
| **Phantom Studio** | Implemented. An Electron 45 + React 19 desktop client with four screens (Prepare, Phantom Studio, Evidence, Settings), a sandboxed renderer and typed IPC. It opens Evidence Bundles, shows the Verifier's result, its reason codes and the Evidence origin, and runs Generate over the bundled case (from source only) |
| **CLI** | Implemented. `run`, `verify`, `list` for synthetic bundles; `intake`, `generate`, `plan` for the case flow. None of them runs candidate or target code |
| **Real OS Execution** | **NOT IMPLEMENTED.** The production execution path is not built; the execution gate is NO-GO and every execution permission is `false`. `REAL_OS_VERIFIED` is never issued |
| **Measured Verification** | **DISABLED.** No bundle is measured; every bundle is `evidenceClass` `synthetic` |

What we do **not** claim: no real bug was reproduced, nothing was verified in a real environment, and no real
application was turned into a phantom. A PASS is the Verifier's result on a hand-written fixture.

## How we built it with Kiro

Every count below is taken from the repository at the release baseline `0a502ec`.

- **Specs** (`.kiro/specs/`, 17 files): requirements, design and task lists for project preparation, the pure Verifier
  and the isolated runner / evidence design. The Verifier design went through three review revisions before any code
  (Git: `docs: approve Task A verifier design`, 2026-11-02), then was built in reviewed stages: gate layer S0–S7,
  axes A1–A4, final verdict.
- **Steering** (`.kiro/steering/`, 6 files): two always-on files (product rules: generation, verification and sharing
  approval stay separate, synthetic is never called measured; development boundaries: no VM, model or network without
  approval, NOT_RUN is never reported as PASS), three file-matched files that load only when Kiro edits the Verifier /
  generator, the runner, or the Studio UI, and one manual session-handoff file.
- **Hooks** (`.kiro/hooks/preparation-check.json`): saving or creating a steering, skill, hook, spec, preparation or
  policy file makes Kiro run the read-only repository check `node tools/prep/check.mjs --hook`.
- **Skill** (`.kiro/skills/phantom-quality-workflow/`): case intake, four-cell review, evidence audit and UI-state
  review, loaded only for those tasks.
- **A policy gate the agent cannot widen by itself**: `prep-policy.json` names the current phase and the exact files and
  actions Kiro may touch. `tools/prep/check.mjs` (95 checks) and its 256 tests check the live policy; every earlier
  phase is kept as a frozen policy fixture (46 files) instead of being edited in place.
- **Human decisions**: 46 decision records (`docs/design/core/stage2/decisions/`) plus the WP-5 amendments. Kiro drafts
  decisions and diffs; only the maintainer approves. Commits are made only after an explicit approval, file by file.
- **Agentic, test-driven fixes** (examples recorded in `apps/studio/docs/gui-acceptance.md` and `visual-review.md`):
  a GUI end-to-end check (G-18) failed because a visually hidden label escaped a table without `position`; Kiro added a
  temporary diagnostic, found the root cause and fixed it with one CSS rule plus a static test, after reverting earlier
  guesses. A Reference panel title that called an internal read failure "Bundle refused" was fixed together with a
  new unit test (Vitest 474 / 474 in the maintainer's run).
- **Security boundaries**: `.kiroignore` keeps secrets, private folders, `node_modules` and build output away from the
  agent; Kiro's sandbox blocks the network by default. The agent twice read ignored paths through the shell
  (2026-11-07 and 2026-12-01). Both incidents are written down
  (`apps/studio/docs/agent-boundary-incident-2026-11-07.md`, `docs/development/agent-boundary-incident-2026-12-01.md`),
  the affected statements were redone from the lockfile or marked NOT_VERIFIED, and the prevention rules were
  tightened.
- **Split of work**: Kiro ran the static checks and type checks; the maintainer ran the unit tests, the 27 GUI
  end-to-end tests, the build and the visual acceptance of 24 screenshots. Results that were not run are written as
  NOT_RUN, never as PASS.
- Development records: Git history from 2026-11-02 (more than 300 commits), `docs/development/kiro-usage-evidence.md`
  (entries for 2026-11-02 to 11-06; later work is recorded in the commits, the policy records and the Studio
  acceptance documents).

## Architecture

```
packages/verifier-core        pure Verifier: contracts, canonical digest, gates S0–S7, axes A1–A4, verdict, report
packages/candidate-generator  Phantom Engine: relation extraction, P0, P1 = P0 + ChangeSet (bundled case only)
packages/runner-controller    Case Intake, Four-Cell Plan, runner policy and state machine (execution refused)
packages/synthetic-cli        CLI and the one Evidence Bundle reader used by the CLI and Studio
apps/studio                   Electron main (bundle reader, case flow, settings) + sandboxed React renderer
```

Studio's main process reads a bundle through the same reader as the CLI and re-runs the Verifier; the renderer only
receives typed view data over IPC.

## Verification of this build (maintainer runs, macOS arm64, 2026-12-01)

- Phantom Studio unit tests: Vitest 474 / 474 passed.
- Studio build and build check passed.
- GUI end-to-end (Playwright): 27 / 27 passed. All bundles synthetic.
- Visual acceptance of 24 screenshots by the maintainer.
- Load time and memory were measured once without a threshold; they are not pass/fail results.

## Known limitations

- Real OS execution is not implemented; measured verification is disabled; no isolated or VM run exists.
- Phantom generation works only for the bundled invented case `candy-counter`.
- Bundles are integrity-checked but not signed: a consistently rewritten bundle is accepted.
- Generate is unavailable in a packaged app; packaging and installation have never been run.
- The setup was verified by the maintainer on macOS: from an anonymous clone of the public repository (install,
  CLI results, unit tests, build) and from a clean source tree (also the five Studio operations). The Studio
  operations have not yet been checked by eye from the public clone.
- `npm audit` reports 9 advisories in development-only dependencies (packaging and test tools); the production-only
  audit reports none. They are not fixed in this build.
- Running the four cells, sharing and Evidence export are disabled in Studio, with the reasons shown.

## Judge Quick Start (macOS, from source)

Needs macOS (tested on arm64), Node.js 22.18.0 or later, and network access for `npm ci` and the Electron binary.
Install, CLI, unit tests and build verified by the maintainer from an anonymous clone of the public repository
(2026-12-02); the Studio window steps were verified from a clean source tree and are not yet checked from the clone.

```sh
git clone https://github.com/nobu-13/phantom-repro-kiroween-2026.git phantom-repro && cd phantom-repro
npm ci --ignore-scripts
node node_modules/electron/install.js        # downloads the Electron 45.2.3 binary
DEMO="$(mktemp -d "${TMPDIR:-/tmp}/phantom-demo.XXXXXX")"
node packages/synthetic-cli/src/bin.ts run --case candy-counter --out "$DEMO/baseline"
node packages/synthetic-cli/src/bin.ts run --case candy-counter --variant mocked-phantom --out "$DEMO/mocked-phantom"
cp -R "$DEMO/baseline" "$DEMO/tampered-sha" && printf ' ' >> "$DEMO/tampered-sha/verification-report.json"
echo "$DEMO"
cd apps/studio && node scripts/build.mjs && node scripts/verify-build.mjs && npx --no-install electron .
```

In the window:
1. **Phantom Studio → Open synthetic bundle** → `baseline`: PASS (`SYNTHETIC · NOT REAL_OS VERIFIED`).
2. Open `mocked-phantom`: FAIL with reason code `target_was_mocked`.
3. Open `tampered-sha`: REJECTED, `bundle_file_sha256_mismatch` (no verdict).
4. Reopen `baseline` and press **Re-verify from disk**: the result is recomputed from the files on disk.
5. **Prepare → Sample phantom → Generate phantom**: `GENERATED · NOT RUN`, no verdict.

## How judges can run it

- **Provided: run from source** on macOS (Judge Quick Start above). This is the path the maintainer's tests cover:
  Generate, PASS, FAIL, REJECTED and Re-verify from disk are each checked by the GUI end-to-end suite (G-18, G-05,
  G-08, the tampered-bundle check and G-06) with bundles made by the same CLI.
- **Not provided: a packaged app.** Packaging has never been run, the app would be unsigned, and Generate is disabled
  in a packaged app because the bundled case data is not in the package.
- **Video**: the demo shows only the steps above, in the same order (see `demo-script.md`).

## Built with

TypeScript, Node.js, Electron, React, Vite, Vitest, Playwright, canonicalize. Fonts: Cinzel Decorative, Cormorant
Garamond, Inter, JetBrains Mono (OFL-1.1). Character artwork generated with ChatGPT (see
`docs/design/references/PROVENANCE.md`).

## Disclosure

Product code was written after the submission period opened; the first commit is 2026-11-02. Preparation documents
(concept, requirements, design), the Kiro configuration and the preparation check scripts existed before Git was
initialised; their creation dates are not recorded (see `docs/compliance/development-provenance.md`). A copy of the
MIT-licensed open-source package `strip-final-newline` is used as a test fixture with its licence. The artwork is
AI-generated; redistribution rights are being confirmed by the maintainer.

## What's next

An isolated runner that executes the four cells in disposable VMs, measured verification with independent
observation, and phantom generation from a real application.
