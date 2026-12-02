# Phantom Studio dependencies and licenses

Installed by the human with `npm install --ignore-scripts` (Electron binary downloaded by the human). Versions are
fixed exactly in `prep-policy.json` and in `apps/studio/package.json`. Kiro did not download, add or change any
dependency.

## Direct dependencies (from `package-lock.json` and `apps/studio/package.json`)

| Package | Version | License | Kind | In the packaged app |
|---|---|---|---|---|
| react | 19.3.1 | MIT | runtime | Bundled into `dist/renderer` by Vite |
| react-dom | 19.3.1 | MIT | runtime | Bundled |
| @fontsource/cinzel-decorative | 5.3.0 | OFL-1.1 | runtime | Font files (latin 700, 900) |
| @fontsource/cormorant-garamond | 5.3.0 | OFL-1.1 | runtime | Font files (latin 500–700) |
| @fontsource/inter | 5.3.0 | OFL-1.1 | runtime | Font files (latin 400–700) |
| @fontsource/jetbrains-mono | 5.3.0 | OFL-1.1 | runtime | Font files (latin 400, 600) |
| electron | 45.2.3 | MIT | dev | The Electron runtime itself |
| @types/react, @types/react-dom | 19.3.0 | MIT | dev | No |
| vite | 8.3.6 | MIT | dev | No |
| @vitejs/plugin-react | 6.2.1 | MIT | dev | No |
| vitest | 5.1.0 | MIT | dev | No |
| happy-dom | 21.0.4 | MIT | dev | No |
| @testing-library/react | 16.3.3 | MIT | dev | No |
| @testing-library/dom | 10.4.2 | MIT | dev | No |
| @testing-library/user-event | 14.6.8 | MIT | dev | No |
| @playwright/test | 1.65.0 | Apache-2.0 | dev | No |
| axe-core | 4.14.0 | MPL-2.0 | dev | No |
| electron-builder | 26.18.0 | MIT | dev | No |

The packaged app also contains `scheduler` 0.28.0 (MIT, bundled with react-dom) and, from the workspace,
`packages/verifier-core` (Apache-2.0) with `canonicalize` 5.1.0 (Apache-2.0) and `packages/synthetic-cli/src/bundle.ts`
(Apache-2.0), all bundled into `dist/electron/main.cjs`.

## Transitive tree

- 380 installed lockfile entries; every entry resolves from `https://registry.npmjs.org/` with a `sha512` integrity
  (checked by script and by `tools/prep/check.test.mjs`).
- Licenses (`package-lock.json` `license` fields; first derived from installed `package.json` files, see
  [agent-boundary-incident-2026-11-07.md](agent-boundary-incident-2026-11-07.md), then recomputed from the lockfile
  with identical counts): MIT 283, ISC 36, Apache-2.0 14, MPL-2.0 13 (axe-core, lightningcss and its
  platform packages), BSD-3-Clause 10, BlueOak-1.0.0 8, BSD-2-Clause 6, OFL-1.1 4, Python-2.0 1 (argparse),
  WTFPL 1, WTFPL OR ISC 1, (WTFPL OR MIT) 1, (MIT OR CC0-1.0) 1, 0BSD 1. None without a license field.
- Every non-MIT/ISC/BSD/Apache/OFL package is a development dependency and is not shipped in the packaged app.
- Engines: all constraints are satisfied by Node.js 26.8.1 (local) and 26.13.0 (CI) and by the root
  `>=22.18.0`; the strictest are vitest (`^22.12.0 || ^24.0.0 || >=26.0.0`) and electron (`>= 22.12.0`).
- Native binaries: the human reported the Electron binary download and Electron.app present. The lockfile lists the
  rolldown and lightningcss bindings for darwin-arm64 and linux-x64-gnu (CI). Local builds and tests ran, which
  needs the darwin-arm64 bindings.

## npm audit

| Item | State |
|---|---|
| Human run of `npm audit` | 6 Moderate, 0 High, 0 Critical (reported by the human) |
| Origin | `minimatch` under `electron-builder` → `app-builder-lib`: 3.1.5 (`@electron/asar`, `dir-compare`, `glob`), 5.1.9 (`filelist`), 9.0.9 (`@electron/universal`), 10.2.6 (top level). All `dev` in the lockfile |
| Advisory | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) (CVE-2026-118764): attacker-controlled glob patterns cause amplified `globParts` in `firstPhasePreProcess()` (with `optimizationLevel >= 2`) and quadratic second-phase work, i.e. CPU/memory denial of service. The advisory references the fix release minimatch 11.0.1; secondary sources give the affected range as `< 11.0.1`, and applicability to 3.1.5 is being discussed in github/advisory-database#10811. Content was rephrased for compliance with licensing restrictions |
| Exploitability here | Needs an attacker-supplied glob pattern. electron-builder only matches patterns from our own `electron-builder.json` (`files`) against our own build output, on the maintainer's machine. Not reachable from the app or from bundle input |
| Fix | Requires minimatch 11.0.1, a major version above what `app-builder-lib` and its dependents request; only an `overrides` entry or a new electron-builder release could change it. Both are dependency changes, not authorized |
| Mapping of all 6 findings to advisory IDs | NOT_VERIFIED (the agent cannot run `npm audit`). GHSA-g3hv-75wg-m249 is the advisory the human named |
| Runtime exposure | None in the packaged app (`files` excludes `node_modules`; runtime code is bundled). Exposure is limited to the build machine while packaging |
| `npm audit fix --force` | Not run (would change versions; dependency changes are not authorized) |
| Kiro re-check | NOT_RUN (`npm audit` needs network access, which is denied) |

## Fonts and artwork

- Fonts: SIL Open Font License 1.1 (fontsource packages). Credited in Settings > About.
- Characters: approved AI-generated artwork (ChatGPT `gpt-image`), see `docs/design/references/PROVENANCE.md`.
  Generator terms of service for public release: NOT_PROVEN (maintainer to confirm).
