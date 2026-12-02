# Phantom Studio review checklists

## Screenshot checklist (after step 4 of [gui-acceptance.md](gui-acceptance.md); criteria V-01 … V-09 there)

Compare each screenshot with `docs/design/references/phantom-studio-approved.png` at 1440 × 900 and 1024 × 680.

- [ ] Home, Target & Conditions (pristine and with errors), Phantom Studio (NOT_RUN, PASS, FAIL, UNVERIFIED,
      REJECTED), Evidence (each tab), Share Review, Import / Re-run, Settings.
- [ ] Phantom character: unchanged face, hair, cape, wings, purple glow and mist; no border, halo or clipping.
- [ ] PASS artwork appears only for a PASS bundle, with SYNTHETIC and NOT REAL_OS VERIFIED visible.
- [ ] FAIL / UNVERIFIED / REJECTED show the seal and the reason code; no green success cue.
- [ ] Gothic heading font, gold panel frames, purple / orange palette, moon, castle, bats, webs, fog.
- [ ] Body text and code readable on opaque panels; focus ring visible.
- [ ] Text size 150 %, high contrast, reduced motion: nothing overlaps or disappears.
- [ ] 1024 px width: collapsed sidebar, reflowed Studio grid, no hidden actions.

## Demo script outline (about 165 s, baseline §14; status NOT_RUN)

The operating steps, expected values, security boundaries and stop conditions are in the
[safe demo path](../../../docs/safe-demo-path.md). Prepare the bundles with the CLI in a temporary directory before
recording (its Sections 4 and 5); nothing is tampered with or typed during the recording. This outline has not been
rehearsed.

1. (15 s) Home: what a phantom is (not a mirror), labels SYNTHETIC / NOT REAL_OS VERIFIED, honest readiness list.
2. (30 s) Generate & Compare → Generate phantom: P0 from the bundled case, P1 = P0 + the same ChangeSet, 24 planned
   trials, `GENERATED · NOT RUN`, no verdict. Say that this is a plan, not a run.
3. (25 s) Phantom Studio: open `baseline` → Verifier PASS with SYNTHETIC / NOT REAL_OS VERIFIED; Evidence summary
   recorded 24 (fixture) / executed 0.
4. (15 s) Evidence: origin `FIXTURE`, executed trials 0, no trace because nothing ran.
5. (35 s) Intentional verification cases: `behavior-mismatch` → FAIL `behavioral_mismatch` (the phantom counts 14,
   the reference 13); `mocked-phantom` → FAIL `target_was_mocked`; `claimed-observations` → UNVERIFIED
   `observation_provenance_insufficient` (not a PASS).
6. (15 s) The prepared `tampered` bundle → REJECTED `bundle_file_sha256_mismatch`, no verdict.
7. (20 s) Disabled actions with their reasons: Run the four cells (Runner not integrated), Share Review (not
   authorized), re-run trials (Runner not integrated).
8. (10 s) Scope: synthetic fixture only; no real application, no real trial, Generate only in the development build.

Narration must say that every result is synthetic, that a synthetic PASS is not proof that a real application works,
that Generate plans but runs nothing, and that the Runner is not connected. Do not show a `REAL_LOCAL` bundle or any
local-run output.

## Kiroween 2026 submission readiness (Studio part)

| Item | State |
|---|---|
| Working application (HACK-02) | Not complete: no real application is processed end to end |
| Desktop client exists and builds | Yes (local build) |
| Client launches | Human GUI E2E runs 24/24 PASS at `bed94a3` and `6efac08` ([gui-acceptance.md](gui-acceptance.md)); NOT_RUN at the current HEAD |
| Screenshots | Taken in the human runs and reviewed ([visual-review.md](visual-review.md)); not committed; none for the current HEAD |
| Video | NOT_RUN |
| Kiro usage evidence for the Studio work | `.kiro/` steering and specs; this session's commits |
| Asset rights | Generator terms NOT_PROVEN (maintainer) |
| Use of "Kiroween 2026" name in the app | Credited in About; navigation logo pending a human decision |
| Public repository and license | Apache-2.0; pushing not done |
