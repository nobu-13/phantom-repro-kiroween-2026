# Next human gate (Phantom Studio)

This is a proposal. It authorizes nothing. The current authorization is the one in `prep-policy.json`.

Status: earlier human runs of Gate 1 passed 24/24 at `bed94a3` and `6efac08` ([gui-acceptance.md](gui-acceptance.md)).
Gate 1 has **not** been run at the current HEAD (Generate / Compare and the Evidence-origin display were added
later); a re-run, including a `REAL_LOCAL` bundle, is still open.

## Gate 1 — GUI acceptance (human-run)

Run steps 1–7 of [gui-acceptance.md](gui-acceptance.md) and return: marker lines of step 1, the Playwright summary
and failures of step 4, the screenshots of step 5, and exit codes and environment (macOS, `node -v`).

## Decisions still open

1. **Kiroween 2026 in the navigation logo**: keep `PHANTOM REPRO` (current) or show `Kiroween 2026` as in the
   approved composite (`BRAND_NAME` in `src/renderer/components/layout/Sidebar.tsx`).
2. **npm audit**: accept GHSA-g3hv-75wg-m249 (dev-only `minimatch`, build machine only) for local packaging, or
   plan a dependency change (new dependency decision).
3. **Agent boundary hook**: optionally add a reviewed `PreToolUse` hook that refuses shell commands naming
   `.kiroignore` paths (see [agent-boundary-incident-2026-11-07.md](agent-boundary-incident-2026-11-07.md)); it needs
   a `tools/prep/check.mjs` review because the hook set is fixed there.
4. **Screenshots in the repository**: whether reviewed screenshots (`apps/studio/review-screenshots/…`) are
   committed as visual review evidence.
5. **Push** so GitHub Actions runs the Studio suite.

## Gate 2 — Local packaging (after Gate 1 passes)

[gui-acceptance.md § Packaging gate](gui-acceptance.md#packaging-gate-after-gui-acceptance-separate-decision).

## Not proposed here

Runner integration, Candidate Generator, REAL_OS, measured verification, sharing, signing and distribution remain
separate gates.
