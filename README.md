# PHANTOM REPRO

PHANTOM REPRO aims to build an executable "phantom" double of an application: a stand-in that keeps only the
behavior needed to reproduce a bug or compare a change, without modifying the original environment. Generation,
verification and sharing approval are kept separate. The project is being built for Kiroween 2026 with Kiro.

> **Status: work in progress. This is not yet a working end-to-end application.**
> What exists today: a verified core library (the Verifier), a runner-controller library, a deterministic Phantom
> Engine that builds the phantom P0 / P1 of one bundled case as data, a CLI that verifies a hand-written synthetic
> fixture and plans the four-cell run of the bundled case, and the Phantom Studio desktop client (Electron + React)
> that opens Evidence Bundles and shows the Verifier's result. Nothing is generated from a real application, and no
> real-OS, isolated or measured run exists. Nothing below should be read as a claim that the product is safe or
> correct.

## What is implemented

| Area | Location | State |
|---|---|---|
| Pure verifier (contracts, validation, canonical digest, gate layer S0–S7, axis evaluation A1–A4, overall verdict, verification report) | `packages/verifier-core` (v0.5.0) | Implemented. Verified with synthetic fixtures only. |
| Runner controller library (runner policy, admission, run deadline, state machine, write-ahead ledger, crash recovery, Lima backend over an injected transport, async process supervision, durable process-ownership journal, OS process binding, HS-01 execution entry; Case Intake, Four-Cell Plan and the local process port used by the CLI) | `packages/runner-controller` (v0.1.0) | Implemented as code. Verified with fake operations and virtual clocks only. Real transports and real process execution are disabled in code. |
| Deterministic Phantom Engine (relation extraction; P0 from the reference, P1 = P0 + the same ChangeSet) | [`packages/candidate-generator`](packages/candidate-generator/README.md) | Implemented for the bundled synthetic `candy-counter` case only. Builds data; never runs a Candidate. No model, no network. |
| CLI (`packages/synthetic-cli`): synthetic verification (`run` / `verify` / `list`), case flow (`intake` / `generate` / `plan`) | [`packages/synthetic-cli`](packages/synthetic-cli/README.md) (v0.1.0) | Implemented. `run` uses a hand-written fixture; `intake` / `generate` / `plan` plan the four cells and run nothing (`NOT_RUN`, no verdict). See [CLI](#cli). |
| CLI local four-cell run (`local-run`) | `packages/synthetic-cli` | Implemented as code and **refused in this build**: both execution permissions in `packages/runner-controller` are `false`. If run, the trials would be child processes of the user's own account, **not isolated**, and the Verifier verdict would be `UNVERIFIED`. This README gives no instructions to run it. |
| Phantom Studio desktop client (Electron 45 + React 19: four screens (Prepare, Phantom Studio, Evidence, Settings), sandboxed renderer, typed IPC, bundle reader over the Verifier, Evidence-origin display, Generate / Compare over the case flow, explicit draft save, local preferences) | [`apps/studio`](apps/studio/README.md) (v0.1.0) | Implemented and unit-tested. Run by a human from the repository (development build). See [Verification state](#verification-state) for what was launched and when. |
| Isolation probes on disposable Lima VMs (B1) and B2 entry probes | `tools/b1`, `tools/b2-entry` | Human-gated host scripts (macOS arm64). Run by the maintainer; sanitized results in `docs/evidence/`. |
| Preparation and configuration checks | `tools/prep` | Implemented. Checks repository configuration only. |

## What is not implemented, disabled or not run

- Phantom generation from a real application, engagement extraction and dependency materialization. The Phantom
  Engine handles only the bundled synthetic case.
- Running the four cells from Studio, re-running trials, sharing, public verification summaries and Evidence export:
  disabled in Studio with their reasons. Generate is unavailable in a packaged Studio app (the case data is not
  packaged).
- An end-to-end run on a real application (Kiroween HACK-02 "working application" is **not complete**).
- Real OS process execution: the HS-01 entry (`/usr/bin/true` only) refuses `REAL_OS` mode unconditionally;
  real OS behaviour is `NOT_RUN`. `REAL_OS_VERIFIED` evidence is never issued. The production execution gate
  (Gate 3, `docs/design/core/stage2/decisions/HD-0036-B2.md`) is `NO-GO` and Production Binding is disabled.
- Measured verification: `DISABLED`. Every bundle is `evidenceClass` `synthetic`.

## Evidence origins and what a verdict means

Every Evidence Bundle is read and re-verified by the same reader (`packages/synthetic-cli/src/bundle.ts`). The CLI
(`verify`) and Studio show the bundle's **Evidence origin**, which the reader checks against fixed labels; an unknown
or inconsistent origin is refused without a verdict.

| Origin | Where the RunRecords come from | Executed |
|---|---|---|
| `FIXTURE` | a hand-written, bundled static fixture (`run`) | nothing ran |
| `LOCAL_SYNTHETIC_FAKE` | the local flow over an in-memory fake port (tests only) | nothing ran |
| `LOCAL_PROCESS_FAKE_DEPS` | the local process port over fake file system, process and clock dependencies (tests only) | nothing was placed or started |
| `REAL_LOCAL` | a local run of the bundled case as child processes of the user's own account | the bundle **records** that local processes ran; not isolated (`NONE_NOT_ISOLATED`) |

- A `REAL_LOCAL` bundle is a record written by its producer, not an independent proof. Its observations are
  `provenanceAssurance` `claim` and its engagement is `absent` (no independent observer). Bundles are
  integrity-checked (SHA-256, artifact digests, report regeneration) but **not signed**: a consistently rewritten
  bundle is accepted by the reader.
- **UNVERIFIED** means the Verifier cannot decide. It is never a PASS. A local bundle (any origin other than
  `FIXTURE`) is always `UNVERIFIED`: its records are claims without an independent observer, and the reader refuses a
  local bundle whose verdict is anything else.
- **LOCAL_MATCH / LOCAL_DIFFER / LOCAL_INCOMPLETE** is the local comparison of the recorded R0 / R1 / P0 / P1 values
  (equal, different, or not every trial observed stably). It is shown next to the verdict and is **not a Verifier
  verdict**: LOCAL_MATCH is not a PASS, not measured and not REAL_OS verified.

## Verification state

| Kind | State |
|---|---|
| Product tests (`npm test`: verifier-core, runner-controller, synthetic-cli, Phantom Studio Vitest, candidate-generator) | 2,259 pass, run by the maintainer on the tree committed as `a3384e2` (macOS arm64). Fake primitives, virtual clocks, temporary directories. |
| Tool tests (B1, B2 Entry) | B1 111/111 and B2 Entry 163/163 pass on the tree committed as `a3384e2`, run by the maintainer on macOS arm64 with Node.js v22.18.0 as `node --test tools/b1/test/*.test.mjs` and `node --test tools/b2-entry/test/*.test.mjs`. See the known issue below. |
| Known issue: `npm run test:b1`, `npm run test:b2-entry` | On Node.js v22.18.0 these scripts fail to start (`MODULE_NOT_FOUND` for the test directory). Not fixed yet. Behaviour on other Node.js versions is not verified. |
| GitHub Actions (`.github/workflows/verify.yml`) | **Not verified** for the current commits (not pushed). |
| B1 isolation probes (real VMs, maintainer's host) | Accepted with limitations (`docs/evidence/b1/README.md`). |
| B2 entry probes (real VMs, maintainer's host) | Accepted with limitations (`docs/evidence/b2-entry/README.md`). |
| Phantom Studio GUI end-to-end (Playwright, human-run) | 27/27 passed in the maintainer's run on 2026-12-01 (macOS arm64, Node.js v26.8.1) on the uncommitted WP-5 tree over `1ce865a`, together with Phantom Studio Vitest 474/474 and the Studio build and build check ([gui-acceptance.md](apps/studio/docs/gui-acceptance.md), "WP-5 closure human run"). This tree includes the WP-5 closure changes (Reference panel ERROR title and its test). All bundles in that run are synthetic; AC-P3 (median 185.8 ms) and AC-P5 (+160672 KiB) are MEASURED without a threshold, not a pass. Generate works only from source, not in a packaged app. Earlier runs: 24/24 at `bed94a3` and `6efac08`. |
| Phantom Studio packaging (.app / zip / dmg), installation | `NOT_RUN`. |
| HS-01 real OS process lifecycle | `NOT_RUN` (execution not authorized). |
| Product end-to-end | `NOT_RUN`. |

Results on one machine and one Node.js version are not a compatibility guarantee. Synthetic results show that the
code behaves as designed against fakes; they are not measurements of a real system.

## Requirements

- Node.js 22.18.0 or later (`package.json` `engines`). Verified by the maintainer only with Node.js v22.18.0 on
  macOS arm64 (tests above); CI is configured for Node.js 26.13.0 but not verified for the current commits.
- npm (the dependency tree is pinned by `package-lock.json`).
- The tests are written for macOS and Linux; only macOS arm64 is verified. Phantom Studio packaging targets macOS
  and is not run.

## Quick start (synthetic tests only)

The public repository `nobu-13/phantom-repro-kiroween-2026` holds the audited source exported from the private
development repository (commit `295c501`, from `3677d05`); the development history (from 2026-11-02) stays in the
private repository.

```sh
git clone https://github.com/nobu-13/phantom-repro-kiroween-2026.git phantom-repro
cd phantom-repro
npm ci --ignore-scripts
npm test                                     # product tests
npm run typecheck
node --test tools/b1/test/*.test.mjs         # B1 harness tests (synthetic)
node --test tools/b2-entry/test/*.test.mjs   # B2 entry harness tests (synthetic)
node tools/prep/check.mjs
```

A fresh clone with these commands has not been verified yet. The tests start no VM and need no network after
`npm ci`; run them with the network disconnected if you want to be sure. Tests create their data in temporary
directories under the OS temporary directory. The tool tests start local `bash`, `git` and `node` child processes
and a local Unix-socket listener; their `curl` / `wget` calls go to stubs placed first on `PATH`, and the locally run
B2 Entry fixtures run under a test-only write guard (an in-process `node:fs` check, **not OS isolation**). Run them
as a normal user, not as root, and not inside a sandbox that forbids local sockets (two B1 tests are skipped there).

The host probe scripts in `tools/b1` and `tools/b2-entry` download pinned assets, create and delete Lima VMs and
require explicit authorization flags bound to a reviewed commit. They are documented for review and reproduction
of the published evidence, not as a quick start. See [START-HERE.md](START-HERE.md).

## Judge Quick Start (macOS, from source)

Everything Phantom Studio shows in this build is **synthetic**. Measured verification is **disabled**: no bundle is
measured, `REAL_OS_VERIFIED` is never issued, and no VM or isolated run happens. A PASS is the Verifier's result on a
hand-written fixture (`SYNTHETIC · NOT REAL_OS VERIFIED`), not a measurement of a real application.

**State (2026-12-02, maintainer runs on macOS, see [gui-acceptance.md](apps/studio/docs/gui-acceptance.md)):**
- From an anonymous clone of the public repository (commit `295c501`): `npm ci`, the Electron install, the CLI
  results (PASS, FAIL `target_was_mocked`, REJECTED `bundle_file_sha256_mismatch`), the Studio unit tests (474 / 474)
  and the Studio build passed. The Studio window was started, but its five operations (Generate, PASS, FAIL,
  REJECTED, Re-verify) were **not yet checked by eye from the public clone** (NOT_PROVEN).
- From a clean source tree (`git archive 46542b1`): the same setup and all five Studio operations behaved as
  described.
- Another Mac and Intel Macs are NOT_RUN.

Needs macOS, Node.js 22.18.0 or later (the Studio runs above used v26.8.1 on arm64) and network access for
`npm ci` and the Electron binary. Electron is pinned to 45.2.3 by `package-lock.json`, which records no install
script for it. `npm ci --ignore-scripts` runs no install scripts, so the step `node node_modules/electron/install.js`
below is there to download the binary before the window starts (it worked in the clean source run). Whether Electron also
fetches a missing binary on first start is **NOT_VERIFIED**: an earlier version of this note rested on reading
`node_modules/electron` in breach of the agent's `.kiroignore` boundary
([incident record](docs/development/agent-boundary-incident-2026-12-01.md)), and Electron's official
[installation guide](https://www.electronjs.org/docs/latest/tutorial/installation) and
[breaking changes](https://www.electronjs.org/docs/latest/breaking-changes/) have not been checked.

```sh
git clone https://github.com/nobu-13/phantom-repro-kiroween-2026.git phantom-repro && cd phantom-repro
npm ci --ignore-scripts
node node_modules/electron/install.js          # downloads the Electron binary (network); --ignore-scripts skips it
DEMO="$(mktemp -d "${TMPDIR:-/tmp}/phantom-demo.XXXXXX")"
node packages/synthetic-cli/src/bin.ts run --case candy-counter --out "$DEMO/baseline"
node packages/synthetic-cli/src/bin.ts run --case candy-counter --variant mocked-phantom --out "$DEMO/mocked-phantom"
echo "$DEMO"
cd apps/studio && node scripts/build.mjs && node scripts/verify-build.mjs && npx --no-install electron .
```

In the window: **Phantom Studio → Open synthetic bundle** and pick `baseline` (PASS) or `mocked-phantom` (FAIL with
the reason code `target_was_mocked`) inside the printed folder; **Evidence** shows Recorded 24 (fixture) and Executed 0.
A three-minute walkthrough is in the [Phantom Studio README](apps/studio/README.md#three-minute-walkthrough-draft-not-rehearsed)
(not rehearsed).

What Generate does: **Prepare → Sample phantom → Generate phantom** builds P0 and P1 (= P0 + the same ChangeSet) for
the one bundled case `candy-counter` and plans the four cells: `GENERATED · NOT RUN`, no trial, no verdict. It does not
read your own application or the conditions draft, and it is unavailable in a packaged app (the case data is not in
the package). Packaging (`npm run package:mac`) is unsigned and has not been run (NOT_RUN).

## CLI

> **SYNTHETIC | NOT REAL_OS VERIFIED.** `run` verifies a bundled, hand-written fixture; `intake` / `generate` /
> `plan` plan the bundled case and run nothing. Nothing the CLI prints is a measurement.

From the repository root, after `npm ci --ignore-scripts`. Bundles are written to a new directory under the OS
temporary directory, never into the repository:

```sh
DEMO="$(mktemp -d "${TMPDIR:-/tmp}/phantom-demo.XXXXXX")"
node packages/synthetic-cli/src/bin.ts run --case candy-counter --out "$DEMO/baseline"
node packages/synthetic-cli/src/bin.ts verify --bundle "$DEMO/baseline"
node packages/synthetic-cli/src/bin.ts list
node packages/synthetic-cli/src/bin.ts run --case candy-counter --variant unengaged-phantom --out "$DEMO/unengaged-phantom"
node packages/synthetic-cli/src/bin.ts plan --case candy-counter
node packages/synthetic-cli/src/bin.ts help
```

For a guided walk-through of the CLI and Phantom Studio on the synthetic fixture (expected results, security
boundaries, success and stop conditions), see the [safe demo path](docs/safe-demo-path.md). Its status is NOT_RUN:
it is written from the code and tests and has not been rehearsed.

`run` / `verify` / `list` were run in the maintainer's working copy; `intake` / `generate` / `plan` are covered by
the CLI tests. Running them from a fresh clone has not been verified yet.

- `run` loads the invented `candy-counter` case, assembles the four cells (reference R0 / R1 and phantom P0 / P1,
  before and after the same dependency update, two scenarios, three trials each), verifies them with
  `packages/verifier-core`, writes an Evidence Bundle to a new directory, reloads it and verifies it again.
- `verify --bundle` recomputes every SHA-256 and artifact digest, re-validates every artifact, regenerates the report
  (which must equal the stored one) and prints the bundle's Evidence origin with its labels and notices.
- `intake` checks the bundled case package; `generate` adds the Phantom Engine (P0, P1 = P0 + the same ChangeSet);
  `plan` binds P0 / P1 to the Four-Cell Plan (`executable=false`, every trial `NOT_RUN`, no verdict).
- `local-run` is refused in this build (see [What is implemented](#what-is-implemented)).

| Verdict | Exit code | Meaning |
|---|---|---|
| PASS | 0 | The Verifier accepted every required axis (A1–A4) for this fixture. A synthetic PASS, never a measured one. |
| FAIL | 1 | The fixture contains positive evidence of a mismatch, for example a phantom that never touches the target (`behavioral_mismatch` / `target_not_engaged`) or a mocked target (`target_was_mocked`). |
| UNVERIFIED | 2 | The Verifier cannot decide, for example because observations are only claimed (`observation_provenance_insufficient`). Not a PASS. |
| (rejected) | 3 | The fixture or the bundle is invalid, tampered with or of an unknown origin. No verdict is produced. |

Other exit codes: `0` for a completed `intake` / `generate` / `plan` step (not a verdict), `4` output path refused,
`64` usage error, `70` internal error (local-run). `--out` must be a path that does not exist yet; the CLI never
overwrites or deletes anything.

Limits:

- `runner_recorded` in the fixture is a Task A fixture value for a hypothetical Runner output, not evidence recorded
  by a PHANTOM REPRO Runner. The CLI never sets it itself.
- The Task B Runner controller is not integrated: `run` does not use `packages/runner-controller`; `intake` / `plan`
  use only its pure Case Intake and Four-Cell Plan functions; `local-run` would use its local process port.
- REAL_OS execution and the product end-to-end run remain `NOT_RUN`. Measured verification remains `DISABLED`.

Details, all variants and the bundle format: [`packages/synthetic-cli/README.md`](packages/synthetic-cli/README.md).

## Repository layout

```
packages/verifier-core/      pure verifier (TypeScript)
packages/runner-controller/  runner controller library (TypeScript)
packages/synthetic-cli/      CLI: synthetic verification, case flow and its bundled fixture / case package (TypeScript)
packages/candidate-generator/ deterministic Phantom Engine for the bundled synthetic case (TypeScript)
apps/studio/                 Phantom Studio desktop client (Electron + React + TypeScript)
tools/prep/                  configuration checks
tools/b1/, tools/b2-entry/   human-gated isolation probes and their synthetic tests
docs/evidence/               sanitized, human-reviewed probe evidence
docs/baseline/               frozen product / design baseline (input documents)
docs/compliance/             Kiroween compliance gate and development provenance
docs/development/            Kiro usage evidence
.kiro/                       Kiro specs, steering, skills, hooks and settings used to build this project
prep-policy.json             current human authorization scope (procedural state, not an access control)
```

Most design documents, specs and evidence are written in Japanese.

## How this project uses Kiro

`.kiro/` is part of the repository on purpose: specs (`.kiro/specs/`), steering rules (`.kiro/steering/`), a skill
(`.kiro/skills/phantom-quality-workflow/`), hooks (`.kiro/hooks/`) and workspace settings (`.kiro/settings/`) record
how the code was produced and reviewed. `docs/development/kiro-usage-evidence.md` describes what each Kiro feature
changed in practice. Work proceeds in human-authorized phases recorded in `prep-policy.json`; a completed phase is
evidence, not an authorization for the next one.

## Provenance and disclosure

- The Git history starts on 2026-11-02 (first commit 16:29 JST). The first product code commit is `b087c05`
  (2026-11-02 21:57 JST), after the Kiroween 2026 submission period opened (2026-10-30 09:00 PT).
- Preparation materials existed before the first commit: `docs/baseline/` (documents dated 2026-11-01 and
  2026-11-02), the Kiro steering / skill / hook configuration and `tools/prep`. Their original creation dates cannot
  be proven from the Git history. They are design inputs and configuration, not product code.
- The provenance record states that no pre-existing product code was reused. Third-party code is limited to the
  npm dependencies below.
- `docs/baseline/` cites external sources as references (listed in those documents).
- Details: `docs/compliance/development-provenance.md`.

## License

Apache License 2.0 — see [LICENSE](LICENSE).

Dependencies: `canonicalize` (Apache-2.0, runtime); `typescript` (Apache-2.0), `@types/node` (MIT) and
`undici-types` (MIT) for development. Phantom Studio adds React, React DOM and four Fontsource font packages
(runtime) and Electron, Vite, Vitest, Testing Library, happy-dom, Playwright, axe-core and electron-builder
(development); versions and licenses: [`apps/studio/docs/dependencies-and-licenses.md`](apps/studio/docs/dependencies-and-licenses.md).

## Security

See [SECURITY.md](SECURITY.md) for how to report a vulnerability and for the current security boundary.
