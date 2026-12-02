# Phantom Studio packaging guide

> Nothing in this guide has been executed. Packaging, launching and installing are run by the human only.
> Distribution, Developer ID signing, notarization and release upload are **not authorized**.

## Configuration (`electron-builder.json`)

| Item | Value |
|---|---|
| App id / product name | `dev.phantom-repro.studio` / `Phantom Studio` |
| Contents | `dist/**/*` and `package.json` only; `node_modules` excluded (runtime code is bundled by Vite) |
| asar | on, with embedded integrity validation fuse |
| Fuses | RunAsNode off, cookie encryption on, NODE_OPTIONS off, inspect arguments off, asar integrity on, only load app from asar on, file:// extra privileges off, ad-hoc re-sign after flipping |
| macOS targets | `dir` (.app), `zip`, `dmg` for arm64 |
| Signing | `identity: null` (no Developer ID), `notarize: false`, `hardenedRuntime: false` |
| Publish | `null` (never uploads) |
| Windows / Linux | `nsis` + `zip` (x64) / `AppImage` + `deb` (x64) declared; **not built or verified** |
| Icon | Electron default. No approved app icon exists; generating one is not authorized |
| Output | `apps/studio/release/` (git-ignored) |

Runtime resource paths: the main process (`dist/electron/main.cjs`) resolves `dist/renderer` and
`dist/electron/preload.cjs` from `app.getAppPath()`, which is `apps/studio` unpackaged and the `app.asar` packaged. Settings go to
`app.getPath('userData')` (`~/Library/Application Support/Phantom Studio` on macOS).

## Human commands

Packaging runs only after GUI acceptance. The exact sequence, inspection points and criteria are in
[gui-acceptance.md § Packaging gate](gui-acceptance.md#packaging-gate-after-gui-acceptance-separate-decision).
Do not commit anything under `release/`.

## Verification still needed

- electron-builder schema accepts the configuration (`electron-builder` validates on start).
- Fuses are set in the produced `.app`.
- The packaged app loads `app://studio/index.html` from the asar (module script over a custom scheme).
- ZIP and DMG open and contain only the `.app`.
- Windows and Linux builds on their own hosts (baseline platforms remain required; nothing is declared unsupported).
