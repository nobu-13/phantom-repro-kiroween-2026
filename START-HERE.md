# Start here

This guide is for people who want to read, build or review PHANTOM REPRO. The project is a work in progress: there
is no end-to-end run of a real application yet. What you can run is a synthetic verification demo, a plan of the
four-cell run of one bundled case, and the Phantom Studio desktop client (see the status in [README.md](README.md)).

## 1. What you can run

| Goal | Commands | Notes |
|---|---|---|
| Install | `npm ci --ignore-scripts` | Node.js 22.18.0 or later. Lifecycle scripts are not needed. |
| Product tests | `npm test` | Synthetic only: fake primitives, virtual clocks, temporary directories. |
| Type check | `npm run typecheck` | |
| Tool tests | `node --test tools/b1/test/*.test.mjs`, `node --test tools/b2-entry/test/*.test.mjs` | Synthetic. They start local `bash` / `git` / `node` child processes and a local Unix-socket listener (two B1 tests are skipped where that is not permitted). Run as a normal user, not root. `npm run test:b1` / `npm run test:b2-entry` fail to start on Node.js v22.18.0 (`MODULE_NOT_FOUND`): a known issue, not fixed yet. |
| Configuration checks | `node tools/prep/check.mjs`, `node --test tools/prep/check.test.mjs` | Check repository configuration only, not product behavior. |
| Synthetic verification demo | `DEMO="$(mktemp -d "${TMPDIR:-/tmp}/phantom-demo.XXXXXX")"`, then `node packages/synthetic-cli/src/bin.ts run --case candy-counter --out "$DEMO/baseline"` and `verify --bundle "$DEMO/baseline"` | Hand-written fixture data; prints PASS / FAIL / UNVERIFIED with the Verifier's reasons. Write bundles outside the repository. See [packages/synthetic-cli/README.md](packages/synthetic-cli/README.md). |
| Guided demo (CLI and Studio) | follow the [safe demo path](docs/safe-demo-path.md) | Synthetic fixture only, with expected results, security boundaries and stop conditions. Status NOT_RUN: written from the code and tests, not rehearsed. |
| Four-cell plan of the bundled case | `node packages/synthetic-cli/src/bin.ts plan --case candy-counter` | Case Intake, Phantom Engine (P0, P1 = P0 + the same ChangeSet), Four-Cell Plan. Runs nothing (`NOT_RUN`, no verdict). |
| Phantom Studio (development build, run by a human) | see [apps/studio/README.md](apps/studio/README.md) and its [GUI acceptance runbook](apps/studio/docs/gui-acceptance.md) | Opens Evidence Bundles and shows the Verifier's result and the bundle's Evidence origin. Not packaged. |

All of the above run locally without VMs and without network access after installation. The test results recorded
in [README.md](README.md#verification-state) were obtained on macOS arm64 with Node.js v22.18.0; other platforms and
Node.js versions are not verified.

## 2. What you should not expect to run

- **Host probes** (`tools/b1/*.sh`, `tools/b2-entry/*.sh`): they download pinned Lima / Ubuntu / Node.js assets,
  create and delete Lima VMs on macOS arm64, and refuse to run without explicit authorization flags bound to a
  reviewed commit. They exist to reproduce and review the published evidence in `docs/evidence/`. Read their
  README files before running anything, and run them only on a machine you control.
- **Real OS process execution**: disabled in code (`REAL_OS` mode is refused; the dedicated workflow
  `.github/workflows/os-lifecycle-harness.yml` is statically disabled).
- **The CLI `local-run`**: refused in this build (both execution permissions are `false`). Even when permitted it
  would run the trials as child processes of your own account, **not isolated**, and the Verifier verdict would be
  `UNVERIFIED`. Do not try to enable it.
- **Phantom generation from a real application, running the four cells, sharing, end-to-end runs**: not
  implemented. The Phantom Engine handles only the bundled synthetic case; Studio's run, re-run, share and export
  actions are disabled with their reasons.
- **Reading a verdict as more than it is**: a `REAL_LOCAL` bundle is a record, not an independent proof;
  `UNVERIFIED` is never a PASS; `LOCAL_MATCH` is a local comparison, not a Verifier verdict (see
  [README.md](README.md#evidence-origins-and-what-a-verdict-means)).

## 3. Reading order

1. [README.md](README.md) — status, Evidence origins, verification state and layout.
2. [packages/synthetic-cli/README.md](packages/synthetic-cli/README.md) and [apps/studio/README.md](apps/studio/README.md)
   — the CLI and the desktop client.
3. `packages/verifier-core/src/index.ts` and `packages/runner-controller/src/index.ts` — public surfaces with
   comments that state what each part does and does not do.
4. `.kiro/specs/01-contracts-pure-verifier/` and `.kiro/specs/02-isolated-runner-evidence/` — requirements,
   design and task records (Japanese).
5. `docs/evidence/*/README.md` — how the probe evidence was produced and what it does not prove.
6. `docs/baseline/` — the frozen product and design baseline used as input (Japanese).

## 4. Working on the repository with Kiro

- Open the repository root as its own Kiro workspace. Do not copy `.kiro/` into your home directory or into other
  projects.
- `.kiro/steering/` contains the rules the agent follows here (for example: synthetic or public inputs only, no
  secrets, human approval before execution). `.kiro/hooks/preparation-check.json` runs the read-only check
  `node tools/prep/check.mjs --hook` when files under `.kiro/` (steering, skills, hooks, specs), `tools/prep/`,
  `docs/baseline/` or `prep-policy.json` are saved or created.
- `.kiro/settings/sandbox.json` asks for the command sandbox with network blocked by default. Confirm in your own
  IDE that it is active; a setting file alone is not proof.
- `prep-policy.json` records which phase is currently authorized. `tools/prep/check.mjs` verifies that the file
  matches a known, human-approved authorization; it is procedural state, not an access control, and it does not
  block code changes by itself.
- Earlier preparation instructions (written for the original preparation kit) remain in `docs/preparation/` as
  records.

## 5. Contributing and security

- Use synthetic or public data only. Never put credentials, private code or personal data into issues, pull
  requests, tests or evidence.
- Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
- License: Apache-2.0 ([LICENSE](LICENSE)).
