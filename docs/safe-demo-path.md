# Safe demo path (synthetic fixture only)

> **SYNTHETIC | NOT REAL_OS VERIFIED.** Every result in this demo comes from the bundled, hand-written `candy-counter`
> fixture or from a plan that runs nothing. No application, Runner, process or VM is started by the demo, and nothing
> shown is a measurement.
>
> **Status: NOT_RUN.** This guide was written from a static review of the code and tests at commit `4af1a9b` and
> revised at `ea78b24` (WP-4: zsh-safe blocks, mandatory rebuild with a freshness check). No part of it has been
> rehearsed. The expected values below are the ones the implementation and its automated tests define;
> a human run of the whole path has not been recorded.

## 1. Overview

PHANTOM REPRO builds a "phantom" of an application: a stand-in that keeps a specified behavior, so that a bug or a
dependency change can be compared without touching the original. The comparison has four cells: the reference before
and after the change (R0 / R1) and the phantom before and after the **same** change (P0 / P1). The Verifier decides
from the recorded evidence whether the phantom reproduces the reference's behavior difference.

This demo shows that idea on one invented case, `candy-counter` (version 1.0.0 throws on a wrapper-only candy;
1.1.0 fixes it), in two parts:

- **CLI** (Section 5): make Evidence Bundles from the fixture in a temporary directory and verify them.
- **Phantom Studio** (Section 6): generate the phantom pair and its plan, then open the same bundles and see how the
  Verifier's PASS, FAIL, UNVERIFIED and the reader's REJECTED are presented.

It needs no network access after installation. The demo bundles and Studio's dedicated user data are placed in one
temporary directory, `$DEMO`. The Studio build writes its output to `apps/studio/dist` (git-ignored), and Vite may
create a cache under `node_modules/.vite`. Other writes by Electron or macOS have not been verified; this guide does
not claim that every write stays in these locations. Its duration has not been measured.

## 2. What this demo proves — and does not prove

It shows:

- The Verifier accepts a consistent fixture (PASS) and rejects deliberately broken ones for a named reason: a
  phantom whose behavior differs from the reference (`behavioral_mismatch`), a phantom that mocks the target
  (`target_was_mocked`), and observations that are only claimed (`observation_provenance_insufficient`, UNVERIFIED).
- A bundle changed after it was written is refused before any verdict (`bundle_file_sha256_mismatch`).
- The Phantom Engine derives P0 from the bundled case and P1 as P0 plus the same ChangeSet, and the Four-Cell Plan
  lists the 24 trials it would need. Nothing is run.
- Studio shows the Evidence origin of a bundle and keeps disabled actions visibly disabled with their reasons.

It does **not** show:

- **A synthetic PASS is not proof that any real application works.** It shows only that the Verifier accepts this
  hand-written fixture.
- **Generate does not run the four cells.** It produces P0, P1 and a plan; every trial stays `NOT_RUN` and there is no
  verdict. A generated phantom and a verified bundle are separate results.
- **A `REAL_LOCAL` bundle is a record, not an independent proof.** This demo does not use one (Section 8).
- **`LOCAL_MATCH` is not a Verifier verdict** and never a PASS. It appears only for local-run bundles, which this demo
  does not use.
- **`UNVERIFIED` is never a PASS.**
- **Generate is disabled in a packaged app** (the case data is not packaged). The demo uses the development build.
- **Sharing, re-running trials and running the four cells are disabled.** No real trial is part of this demo.

The FAIL and UNVERIFIED bundles are **intentional verification cases**: their expected result is written in the
fixture before the run (`node packages/synthetic-cli/src/bin.ts list` prints it).

## 3. Prerequisites

- macOS on Apple silicon (arm64). Other platforms are not verified.
- Node.js 22.18.0 or later (the recorded test runs used v22.18.0).
- A clean checkout of this repository at a reviewed commit, with dependencies installed by you from the lockfile:
  `npm ci --ignore-scripts`. A fresh clone has not been verified yet.
- For the Studio part: the prerequisites of the [GUI acceptance runbook](../apps/studio/docs/gui-acceptance.md).
  The Studio is rebuilt as part of this demo (Section 4, step 4b); an existing `apps/studio/dist` is never reused.
- No other Phantom Studio window open.

How to run the commands:

- Use **one** terminal window with the macOS default shell (zsh) for the whole demo. The variables `$REPO` and `$DEMO`
  and the temporary directory (`TMPDIR`) must stay the same from Section 4 to the end; a new window loses them.
- Paste one block at a time. The blocks contain no comments and no command stored in a variable, so they work in an
  interactive zsh as well as in bash.
- Every block ends with a line that prints a marker such as `STEP_4A_OK` or `exit=<code>`. If the marker is missing,
  or the exit code differs from the one listed below the block, stop (Section 10). Do not continue with the next block.
- Every block starts with `cd "$REPO"` or `cd "$REPO/apps/studio"`, so it does not depend on where the previous block
  left the shell.

All commands below are run by a human.

## 4. Safe workspace preparation

Make one new directory under the OS temporary directory. All demo bundles and designated Studio user-data are placed
under `$DEMO`. The Studio build writes to `apps/studio/dist` and may create cache files under `.vite`. Additional
writes by Electron, Vite, or macOS have not been fully verified. Do not use the repository's existing `candy-bundle/`
directory or write any bundle into the repository.

**Step 4a. Variables, workspace and snapshot.** Run this block from inside your checkout of the repository.

```sh
REPO="$(git rev-parse --show-toplevel)" && cd "$REPO" && DEMO="$(mktemp -d "${TMPDIR:-/tmp}/phantom-demo.XXXXXX")" && chmod 700 "$DEMO" && mkdir -m 700 "$DEMO/bundles" "$DEMO/user-data" && : > "$DEMO/user-data/.phantom-studio-e2e-user-data" && : > "$DEMO/started" && git status --porcelain --untracked-files=all > "$DEMO/git-status.before" && git rev-parse HEAD > "$DEMO/head.txt" && echo "REPO=$REPO" && echo "DEMO=$DEMO" && echo STEP_4A_OK
```

Expected: the two paths, then `STEP_4A_OK`.

- `$DEMO/user-data` becomes Studio's dedicated user data. Studio accepts it only because it is a real directory inside
  the OS temporary directory and contains the marker file `.phantom-studio-e2e-user-data`; otherwise it prints
  `PHANTOM_STUDIO_TEST_USER_DATA_REFUSED <reason>` and exits with code 2 instead of using your real
  `~/Library/Application Support/Phantom Studio`. This selects a directory; it is not OS-level isolation.
- `git-status.before` is compared at the end (Section 6, step 11). `started` is the reference time for the build
  freshness check below.

**Step 4b. Rebuild Studio and check that the build is fresh.**

```sh
cd "$REPO/apps/studio" && node scripts/build.mjs && node scripts/verify-build.mjs && test dist/electron/main.cjs -nt "$DEMO/started" && test dist/electron/preload.cjs -nt "$DEMO/started" && test dist/renderer/index.html -nt "$DEMO/started" && grep -rqF 'Fixture (hand-written synthetic RunRecords)' dist/renderer && grep -rqF 'GENERATED · NOT RUN' dist/renderer && echo STEP_4B_BUILD_FRESH; cd "$REPO"
```

Expected: `PHANTOM_STUDIO_BUILD_OK main+preload+renderer`, eight `PASS` lines, `PHANTOM_STUDIO_BUILD_VERIFY_OK`, then
`STEP_4B_BUILD_FRESH`.

- `verify-build.mjs` checks the content of the build (entry files, approved images, no remote URLs, allowed
  modules); it does **not** check that the build is recent. Freshness is shown only by the last five checks of this
  block: the three entry files are newer than `$DEMO/started`, and the renderer contains the Evidence-origin text
  of WP-1 ("Fixture (hand-written synthetic RunRecords)") and the Generate state text ("GENERATED · NOT RUN").
- An existing `apps/studio/dist` from an earlier build may lack these texts. Never launch Studio for the demo
  without `STEP_4B_BUILD_FRESH`.
- Until a human records a successful run of this block, the build state of the current commit is BUILD NOT_RUN.

## 5. CLI demonstration

Run each block separately and compare the printed `exit=` value with the expected exit code below it. A different
exit code means stop. A non-zero code is expected for the intentional verification cases.

**Step 5a. List the cases and variants.** Expected: `exit=0`.

```sh
cd "$REPO" && node packages/synthetic-cli/src/bin.ts list; echo "exit=$?"
```

**Step 5b. Baseline bundle.** Expected: `exit=0`.

```sh
cd "$REPO" && node packages/synthetic-cli/src/bin.ts run --case candy-counter --out "$DEMO/bundles/baseline"; echo "exit=$?"
```

**Step 5c. Behavior mismatch (intentional FAIL).** Expected: `exit=1`.

```sh
cd "$REPO" && node packages/synthetic-cli/src/bin.ts run --case candy-counter --variant behavior-mismatch --out "$DEMO/bundles/behavior-mismatch"; echo "exit=$?"
```

**Step 5d. Mocked phantom (intentional FAIL).** Expected: `exit=1`.

```sh
cd "$REPO" && node packages/synthetic-cli/src/bin.ts run --case candy-counter --variant mocked-phantom --out "$DEMO/bundles/mocked-phantom"; echo "exit=$?"
```

**Step 5e. Claimed observations (intentional UNVERIFIED).** Expected: `exit=2`.

```sh
cd "$REPO" && node packages/synthetic-cli/src/bin.ts run --case candy-counter --variant claimed-observations --out "$DEMO/bundles/claimed-observations"; echo "exit=$?"
```

**Step 5f. Re-verify the baseline from disk.** Expected: `exit=0`.

```sh
cd "$REPO" && node packages/synthetic-cli/src/bin.ts verify --bundle "$DEMO/bundles/baseline"; echo "exit=$?"
```

**Step 5g. Tampered copy (one extra byte in its report), then verify it.** Expected: `STEP_5G_TAMPERED_COPY_OK`,
then `exit=3`. The copy and the change are made only inside `$DEMO`.

```sh
cd "$REPO" && cp -R "$DEMO/bundles/baseline" "$DEMO/bundles/tampered" && printf ' ' >> "$DEMO/bundles/tampered/verification-report.json" && echo STEP_5G_TAMPERED_COPY_OK && node packages/synthetic-cli/src/bin.ts verify --bundle "$DEMO/bundles/tampered"; echo "exit=$?"
```

If `STEP_5G_TAMPERED_COPY_OK` is missing, the printed exit code belongs to the failed copy, not to `verify`: stop.

What to check in the output:

| Command | Expected exit | Expected output |
|---|---|---|
| `list` | 0 | header `PHANTOM REPRO synthetic verification demo`, `SYNTHETIC \| NOT REAL_OS VERIFIED`, and one `--variant <name>: expected <verdict> <reason>` line per variant |
| `run` (baseline) | 0 | `overall verdict: PASS (SYNTHETIC, NOT REAL_OS VERIFIED)`, `RunRecords verified: 24 (synthetic, from the bundled fixture)`, notices |
| `run --variant behavior-mismatch` | 1 | the line `After the change the phantom counts 14 candies where the reference counts 13.`, `expected (registered in the fixture): FAIL behavioral_mismatch`, `overall verdict: FAIL (…)`, an axis line starting `A2 FAIL behavioral_mismatch` |
| `run --variant mocked-phantom` | 1 | `expected (registered in the fixture): FAIL target_was_mocked`, `overall verdict: FAIL (…)`, an axis line with `target_was_mocked` |
| `run --variant claimed-observations` | 2 | `expected (registered in the fixture): UNVERIFIED observation_provenance_insufficient`, `overall verdict: UNVERIFIED (…)` |
| `verify` (baseline) | 0 | `integrity: SHA-256 of every file, every artifact digest and the regenerated report match (not signed)`, `overall verdict: PASS (SYNTHETIC, NOT REAL_OS VERIFIED)` |
| `verify` (tampered) | 3 | on standard error: `REJECTED: bundle_file_sha256_mismatch` and `no verdict was produced.` |

Optional: `cd "$REPO" && node packages/synthetic-cli/src/bin.ts plan --case candy-counter; echo "exit=$?"`
(expected `exit=0`) prints the same case flow that Studio's Generate runs: Case
Intake, P0 / P1, the Four-Cell Plan with every trial `NOT_RUN`, and
`executable: false  execution status: NOT_RUN  verdict: none (nothing ran; no RunRecord exists)`.

The integrity check is not a signature: anyone who can rewrite every file of a bundle consistently can produce
another valid bundle.

## 6. Studio demonstration

Launch the development build with the dedicated user data, only after `STEP_4B_BUILD_FRESH` (Section 4). The command
stays in the foreground until you quit Studio; the shell then returns to the repository root and prints Studio's exit
code. Expected after Cmd+Q: `exit=0`.

```sh
cd "$REPO/apps/studio" && npx --no-install electron . --phantom-studio-test-user-data="$DEMO/user-data"; echo "exit=$?"; cd "$REPO"
```

No network permission is granted for this launch. The manual launch does not use the loopback exception of the GUI
E2E, and none of its network activity has been measured (NOT_VERIFIED).

Open bundles with **Open synthetic bundle** and the native folder dialog; choose the folders under `$DEMO/bundles`.

| # | Screen and action | Expected result |
|---|---|---|
| 1 | **Home** | One window "Phantom Studio"; the labels SYNTHETIC / NOT REAL_OS VERIFIED in the header; the Backend readiness list |
| 2 | **Generate & Compare** → **Generate phantom** | Notification `P0 and P1 generated for candy-counter and bound to the Four-Cell Plan. NOT RUN: no trial ran, no verdict.`; status `GENERATED · NOT RUN`; P0 candidate `sha256:67ffc633fc4aa77de6af1d78535105e01a4dea69bd01682dce1c2273c78c8bb1`, P1 candidate `sha256:7116763ee6bed0f2f98443a755b5c65d11fd82a5013c59343cc552ff12ab3737`; "P1 = P0 + ChangeSet"; 24 planned trials, all not run; no PASS artwork. Say: this is a plan, not a run and not a verdict |
| 3 | **Phantom Studio** → open `baseline` | Notification `Opened baseline. Verifier result: PASS (SYNTHETIC).`; PASS artwork with `SYNTHETIC · NOT REAL_OS VERIFIED`; the Evidence summary shows PASS, Recorded 24 (fixture) and Executed 0 |
| 4 | **Evidence** (baseline open) | Evidence origin `FIXTURE` "Fixture (hand-written synthetic RunRecords)"; 24 planned, 24 recorded (fixture); executed trials `0 — no process ran; the Runner is not integrated`; no trace, because nothing ran |
| 5 | **Phantom Studio** → open `behavior-mismatch` | Verifier result FAIL with reason `behavioral_mismatch`; no PASS artwork. Say: intentional verification case |
| 6 | open `mocked-phantom` | Verifier result FAIL with reason `target_was_mocked`; no PASS artwork. Intentional verification case |
| 7 | open `claimed-observations` | Verifier result UNVERIFIED with reason `observation_provenance_insufficient`; no PASS artwork. Say: UNVERIFIED is not a PASS |
| 8 | open `tampered` | Notification starting `Bundle refused:`; status REJECTED with `bundle_file_sha256_mismatch`; no verdict and no PASS artwork |
| 9 | Disabled actions | **Phantom Studio**: "Run the four cells" is disabled with "Not integrated: the Task B Runner is not connected to Studio, so no trial can run."; **Share Review**: "Create share package" is disabled with "Not authorized: creating or uploading a share package is outside this phase."; **Import / Re-run**: "Re-run R0 / R1 / P0 / P1 trials" is disabled with "Not integrated: re-running R0/R1/P0/P1 trials needs the Runner, which is not connected." Clicking a disabled action changes nothing |
| 10 | Quit with **Cmd+Q** | The app exits (closing the window alone keeps it in the Dock); the terminal prints `exit=0` and is back in `$REPO` |
| 11 | In the same terminal, run the block below | `STEP_6_NO_STUDIO_PROCESS`, then `STEP_6_GIT_STATUS_UNCHANGED` |

Step 11 block (same terminal, so `$REPO` and `$DEMO` are still set):

```sh
cd "$REPO" && { pgrep -fl 'Electron.app/Contents/MacOS/Electron' || echo STEP_6_NO_STUDIO_PROCESS; } && git status --porcelain --untracked-files=all | diff "$DEMO/git-status.before" - && echo STEP_6_GIT_STATUS_UNCHANGED
```

If `pgrep` lists a process instead of printing `STEP_6_NO_STUDIO_PROCESS`, an Electron process is still running: stop
and record it (other Electron-based apps on the machine can match too; record the listed command lines).
If `diff` prints anything, the repository changed: stop.

If you browse the bundle folders in the Finder or the folder dialog, macOS may create a `.DS_Store` file inside a
bundle; the reader then refuses it with `bundle_entries_unexpected`. Whether that happens has not been verified.

Where the demo left its files:

- `$DEMO/bundles/` — the five bundles; `$DEMO/user-data/` — Studio's Chromium profile and, if you changed a
  preference, `phantom-studio-settings.json`; `$DEMO/git-status.before`.
- `apps/studio/dist/` — the Studio build (git-ignored).

The demo instructions do not intentionally create additional files outside the documented locations. Other writes by
Electron, Vite, or macOS have not been fully verified. The CLI never deletes anything; delete `$DEMO` yourself when you no longer need it, after
checking that the variable still points at the directory printed in Section 4.

## 7. Expected results

| Item | Expected | Shown by |
|---|---|---|
| Baseline | SYNTHETIC PASS (exit 0) | CLI `run` / `verify`, Studio step 3 |
| Behavior mismatch | FAIL `behavioral_mismatch`, intentional (exit 1) | CLI `run`, Studio step 5 |
| Mocked phantom | FAIL `target_was_mocked`, intentional (exit 1) | CLI `run`, Studio step 6 |
| Claimed observations | UNVERIFIED `observation_provenance_insufficient` (exit 2) | CLI `run`, Studio step 7 |
| Tampered bundle | REJECTED `bundle_file_sha256_mismatch`, no verdict (exit 3) | CLI `verify`, Studio step 8 |
| Generate | GENERATED · NOT RUN, no verdict | Studio step 2 (CLI `plan`: exit 0, `NOT_RUN`) |
| Evidence origin | `FIXTURE`, executed trials 0 | CLI `verify` header, Studio step 4 |

Where these values come from: the exit codes, reason codes and CLI lines from `packages/synthetic-cli/src/cli.ts`,
the fixture `packages/synthetic-cli/fixtures/candy-counter.fixture.json` and `packages/synthetic-cli/test/cli.test.ts`;
the Studio texts and digests from `apps/studio/src` and the tests `apps/studio/test/main/bundle-adapter.test.ts`,
`apps/studio/test/main/case-flow-adapter.test.ts` and `apps/studio/test/e2e/studio.e2e.ts` (G-05, G-08 … G-10, G-18).
The GUI end-to-end suite has **not** been run at the current commit, and no GUI test opens the `behavior-mismatch`
bundle (its Studio result is covered by the main-process test `bundle-adapter.test.ts`).

## 8. Security boundaries

- Synthetic data only. Do not open any other folder in Studio, and do not show real code, credentials or personal
  data during a recorded demo.
- **Do not open or show a `REAL_LOCAL` bundle or any local-run output** (for example a Stage 2B run directory). They
  are not part of this demo.
- **Do not run** `local-run`, `packages/synthetic-cli/src/local-real-run.ts`, the host probe scripts in `tools/b1`
  or `tools/b2-entry`, or anything that starts a VM. Do not change any `*_AUTHORIZED` constant.
- Do not launch Studio without `--phantom-studio-test-user-data`, and do not use a packaged app for this demo.
- Do not write bundles into the repository (the CLI refuses an existing `--out` path with exit 4; it never overwrites).
- No network access is needed. Studio refuses external navigation, new windows and network requests (checked by the
  GUI test G-02 in earlier human runs, not at the current commit).

## 9. Success criteria

The demo succeeded when all of these hold:

- Every CLI command in Section 5 ended with the listed exit code and printed the listed lines.
- Every Studio step in Section 6 showed the listed result.
- The PASS artwork appeared only for `baseline`; FAIL, UNVERIFIED and REJECTED were shown with their reason codes.
- SYNTHETIC / NOT REAL_OS VERIFIED stayed visible; executed trials stayed 0; Generate stayed `NOT RUN` with no verdict.
- `git status` before and after the demo is the same (Section 6, step 11).
- The bundles and the user data the demo asked you to create exist under `$DEMO` (`$DEMO/bundles/`, `$DEMO/user-data/`).
- The Studio build output is in its build output directory, `apps/studio/dist`.
- These criteria do not establish that no other write happened on the host; the demo does not require or prove the
  absence of side effects elsewhere on the system.

Record the date, `node -v`, the macOS version, the commit and any difference. Until such a record exists, the status
of this demo remains NOT_RUN.

## 10. Stop conditions

Stop at once, quit Studio with Cmd+Q and record the command and the symptom (without file contents) when:

- a block does not print its marker (`STEP_…`) or prints a different `exit=` value than listed;
- a command ends with a different exit code, or prints `INTERNAL ERROR`, `refused:` or a usage message;
- any bundle other than `baseline` shows PASS or the PASS artwork;
- any screen shows `REAL_LOCAL`, a local comparison (`LOCAL_MATCH` / `LOCAL_DIFFER` / `LOCAL_INCOMPLETE`) or a
  non-zero executed trial count;
- Studio prints `PHANTOM_STUDIO_TEST_USER_DATA_REFUSED`, shows a blank window, or Generate ends REJECTED or ERROR;
- the system asks for network, Keychain or other permissions;
- `git status` differs from `git-status.before`.

Do not work around a failure (no other folder, no other flags, no edits to the code or the policy). Report it instead.

## 11. Known limitations

- Only the bundled synthetic case exists. Phantom generation from a real application is not implemented.
- The Task B Runner is not integrated: no cell, trial or re-run can be executed. Real OS execution is not authorized
  and measured verification is disabled.
- Sharing, public summaries, export and the recipient-side re-run are not available.
- Generate works only in the development build; packaging, installation and a packaged demo are NOT_RUN.
- The GUI end-to-end suite has not been run at the current commit; CI on GitHub Actions, Linux and a fresh clone are
  not verified.
- The CLI's own `help` text still shows `--out ./candy-bundle` as an example; use a path under `$DEMO` as above.
- Bundle integrity is checked but not signed.

See also: [README.md](../README.md), [START-HERE.md](../START-HERE.md),
[packages/synthetic-cli/README.md](../packages/synthetic-cli/README.md), [apps/studio/README.md](../apps/studio/README.md)
and [apps/studio/docs/known-limitations.md](../apps/studio/docs/known-limitations.md).
