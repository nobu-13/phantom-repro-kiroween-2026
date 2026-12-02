# Phantom Studio security risk register

Scope: the Electron client under `apps/studio`. "Evidence" says how a mitigation was checked. Nothing here was
verified in a running Electron process or in a packaged app yet; the GUI runbook
([gui-acceptance.md](gui-acceptance.md)) lists the checks that close those gaps.

Exposure columns:

- **Build-time**: the maintainer's machine while building, testing or packaging (dev dependencies run here).
- **Packaged artifact**: what a packaged `.app` would contain and run. "Expected" means derived from configuration
  and lockfile; "Verified" would need an inspected artifact. No artifact exists, so nothing is Verified.

## Application risks

| ID | Risk | Mitigation | Evidence | Residual |
|---|---|---|---|---|
| SR-01 | Renderer compromise reaches Node.js or the file system | sandbox, contextIsolation, nodeIntegration off, one frozen preload object, no `ipcRenderer` exposure | Unit + static tests; G-01 prepared | Runtime NOT_RUN |
| SR-02 | A page or frame other than the app calls IPC | Sender check (top frame, `app://studio`) on every handler | Unit tests with hostile senders | Electron `senderFrame` semantics NOT_RUN |
| SR-03 | Path or command injection through IPC | No channel takes a path, URL or command; folders/files only from native dialogs; random session ids | Unit + static tests | — |
| SR-04 | Remote content, navigation, new windows, network | CSP `'self'`, navigation guards, window-open deny, webview prevented, request filter | Unit tests (pure); G-02 prepared (`*.invalid` hosts only) | Enforcement NOT_RUN |
| SR-05 | `app://` handler serves files outside the renderer | Decoded-segment check, root prefix, MIME allow-list, lstat regular file | Unit tests incl. encoded traversal | — |
| SR-06 | Renderer fabricates or alters a verdict | Verdict copied from the Verifier; unknown → REJECTED; static scan | Unit, component, static tests | Static scan cannot exclude every indirect path |
| SR-07 | PASS artwork without a Verifier PASS | Single gated component; withdrawn while re-verifying | Component + static tests; G-05/G-08/G-09 prepared | — |
| SR-08 | Tampered or swapped bundle | Existing reader + time-of-check guard on the re-read input | Unit tests; G-10 prepared | Not signed: a consistent rewrite of all files is accepted (documented) |
| SR-09 | Draft write clobbers a link target | Validate first; absolute `.json`; symlink / non-regular refused; dialog confirms overwrite | Unit tests; G-12 prepared | Real dialog behaviour NOT_RUN |
| SR-10 | Settings file abuse | Fixed name, 16 KiB, exact keys, atomic 0600 write, symlink refused | Unit tests; G-16 prepared | — |
| SR-11 | Secrets or host paths shown or sent | No logging, basename only, error boundary hides messages, no telemetry | Static tests | — |
| SR-12 | ESM entry runs pre-ready code after `ready` (scheme registration fails) | Main built as CommonJS `main.cjs` | Static test on build config | Startup NOT_RUN |
| SR-13 | GUI tests overwrite real user data | `--phantom-studio-test-user-data` accepted only for a marked directory inside the OS temp dir, unpackaged only; otherwise exit 2 | Unit tests (`test-user-data.test.ts`), static e2e config test | — |
| SR-14 | Playwright needs the inspector / debugging port | Only in unpackaged runs started by Playwright; packaged fuses disable inspect arguments | Config | Packaged behaviour NOT_RUN |
| SR-15 | Module script over a custom scheme fails (blank window) | `app` registered `standard` + `secure` | — | Detected by G-01/G-03; NOT_RUN |

## Dependency and packaging risks

| ID | Risk | Build-time exposure | Packaged artifact exposure | Evidence | Residual |
|---|---|---|---|---|---|
| DR-01 | GHSA-g3hv-75wg-m249 in `minimatch` 3.1.5 / 5.1.9 / 9.0.9 / 10.2.6 (glob-pattern amplification, CPU/memory DoS) | Present: electron-builder runs it on the maintainer's machine, with glob patterns from our own config only (not attacker-controlled) | Expected none: `minimatch` is `dev` in the lockfile; `files` excludes `node_modules`; runtime code is bundled | Lockfile `dev` flags; `npm ls minimatch --all` | Artifact contents NOT_VERIFIED (no package built). The other audit findings' IDs NOT_VERIFIED |
| DR-02 | Other dev tooling (Vite, Vitest, Playwright, happy-dom, axe-core) | Runs locally and in CI | Expected none (dev only) | Lockfile | Artifact NOT_VERIFIED |
| DR-03 | Runtime libraries (react, react-dom, scheduler, fonts, verifier-core, canonicalize) | Built into `dist/` | Expected present, bundled into `dist/` | `package-lock.json` non-dev list | Artifact NOT_VERIFIED |
| DR-04 | Electron runtime (45.2.3) | Runs during GUI tests | Present (the app is Electron) | Version pinned | Chromium/Electron CVEs follow upstream releases |
| DR-05 | Fuses not applied | — | Configured in `electron-builder.json` | Static config test | `electron-fuses read` on a real `.app` NOT_RUN |
| DR-06 | Unsigned app (no Developer ID, no notarization) | — | Gatekeeper warning; local use only | — | Distribution not authorized |
| DR-07 | Lockfile drift | `npm ci --ignore-scripts`; registry + sha512 checked | — | `tools/prep/check.test.mjs` | GitHub Actions run NOT_RUN |

## Process risk

| ID | Risk | Mitigation | Residual |
|---|---|---|---|
| PR-01 | Agent reads `.kiroignore` paths through the shell | Incident recorded; rules in [agent-boundary-incident-2026-11-07.md](agent-boundary-incident-2026-11-07.md); lockfile-only inventory; human-run `verify-build.mjs` | No mechanical enforcement until a reviewed hook is added (human decision) |
