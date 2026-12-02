# PHANTOM REPRO — demo script (English, under 180 seconds)

Status: **DRAFT, not rehearsed, not recorded.** Written on 2026-12-01 under Human Decision
WP5-RELEASE-COMPLIANCE-AMENDMENT-20261201 for the release baseline `0a502ec`. Timings are targets; the maintainer times
a rehearsal before recording.

## Before recording

- Follow the Judge Quick Start in [devpost-submission.md](devpost-submission.md) up to the Studio launch, so that
  `baseline`, `mocked-phantom` and `tampered-sha` exist in `$DEMO`.
- Studio at 1440 × 900, Settings at the defaults (follow the system motion setting, text 100 %).
- Show no home folder, user name or terminal history on screen. Pick bundles from the temporary folder only.

## Script (target 2:40)

| Time | Screen and action | Narration |
|---|---|---|
| 0:00–0:15 | Phantom Studio, nothing loaded (NOT RUN character) | "PHANTOM REPRO builds a phantom double of an app to reproduce a bug or compare a change, without touching the original. Everything you see in this build is synthetic." |
| 0:15–0:45 | **Prepare**: point at the three tools, then **Sample phantom → Generate phantom** | "Three separate tools. Generate builds P0 from the reference and P1 as P0 plus the same ChangeSet, for one bundled case, and plans the four cells. Nothing runs: GENERATED, NOT RUN, no verdict." |
| 0:45–1:15 | **Phantom Studio → Open synthetic bundle → baseline** | "Now a bundle. The Verifier re-reads every file, checks the digests and recomputes the report. PASS, labelled SYNTHETIC and NOT REAL_OS VERIFIED: it is the Verifier's result on a hand-written fixture." |
| 1:15–1:40 | Open **mocked-phantom** | "A phantom that mocks its target fails, with the reason code target_was_mocked." |
| 1:40–2:00 | Open **tampered-sha** | "Change a single byte, and the reader refuses the bundle before any verdict: REJECTED." |
| 2:00–2:20 | Reopen baseline, **Re-verify from disk**, then **Evidence** | "Re-verify reads the files on disk again and gets the same PASS. Evidence shows where the records come from: recorded 24 from the fixture, executed 0. Real OS execution is not implemented and measured verification is disabled; we never call synthetic data measured." |
| 2:20–2:40 | Code editor: `.kiro/steering`, `.kiro/hooks`, `prep-policy.json` | "We built it with Kiro specs, steering, hooks and a skill, and a policy gate that tells the agent exactly what it may change. Every phase was a human decision. Next: an isolated runner and measured verification." |

## Screen operations in order

1. Sidebar **Phantom Studio** (empty state).
2. Sidebar **Prepare** → tab **Sample phantom** → **Generate phantom** (GUI end-to-end check G-18).
3. Sidebar **Phantom Studio** → **Open synthetic bundle** → choose `$DEMO/baseline` (G-05).
4. **Open synthetic bundle** → `$DEMO/mocked-phantom` (G-08).
5. **Open synthetic bundle** → `$DEMO/tampered-sha` (tampered-bundle check).
6. **Open synthetic bundle** → `$DEMO/baseline`, then **Re-verify from disk** (G-06), then **Open full Evidence view**.
7. Switch to the code editor.

Each step is covered by the maintainer's GUI end-to-end run (27 / 27, bundles made with the same CLI). The video
itself is not recorded yet.

## Claims that must not appear

- That a real bug was reproduced, or that anything was verified in a real environment or on a real OS.
- That results are measured, or that the app is safe, correct or production-ready.
- Numbers of users, adoption or performance claims.
- The packaged app (not run) or Generate in a packaged app (unavailable).
