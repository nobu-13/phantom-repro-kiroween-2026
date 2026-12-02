# Synthetic verification demo CLI

> **SYNTHETIC | NOT REAL_OS VERIFIED.** `run` is a demo of the verifier on hand-written fixture data, and `intake` /
> `generate` / `plan` plan the bundled case. None of them is a product end-to-end run: they start no application,
> Runner, process or VM, and nothing they print is a measurement. The local four-cell run (`local-run`) is refused in
> this build; see [Local four-cell run](#local-four-cell-run-refused-in-this-build).

The CLI lets you run PHANTOM REPRO's existing verifier (`packages/verifier-core`) on a bundled synthetic case
with one command. It assembles the four cells (R0 / R1 / P0 / P1, two scenarios, three trials each), writes an
Evidence Bundle to a new directory, reloads the bundle from disk, verifies it again and prints PASS, FAIL or
UNVERIFIED with the verifier's reasons.

## Run it

Requirements: Node.js 22.18.0 or later and the repository's locked dependencies (`npm ci --ignore-scripts`, see
the root README). The CLI has no dependencies of its own and is not an npm workspace.

From the repository root, writing the bundle to a new directory under the OS temporary directory:

```sh
DEMO="$(mktemp -d "${TMPDIR:-/tmp}/phantom-demo.XXXXXX")"
node packages/synthetic-cli/src/bin.ts run --case candy-counter --out "$DEMO/baseline"
node packages/synthetic-cli/src/bin.ts verify --bundle "$DEMO/baseline"
node packages/synthetic-cli/src/bin.ts list
```

- `--out` is required and must be a path that does not exist yet (its parent must exist). The CLI never
  overwrites or deletes anything. Delete the bundle yourself when you no longer need it.
- Write bundles outside the repository. The `--out ./candy-bundle` example in `help` writes into the current
  directory; an existing `candy-bundle/` is refused (exit `4`).
- The [safe demo path](../../docs/safe-demo-path.md) walks through `list`, `run`, `verify` and Phantom Studio on this
  fixture with the expected results and stop conditions (status NOT_RUN: not rehearsed).
- `--variant <name>` runs a deliberately broken version of the case. Each variant's expected result is written
  in the fixture before the run. `list` shows them:

| Variant | Expected | What is wrong |
|---|---|---|
| (none) | PASS | nothing |
| `unengaged-phantom` | FAIL `behavioral_mismatch` (`target_not_engaged`) | the phantom never touches the target artifact |
| `mocked-phantom` | FAIL `target_was_mocked` | the phantom replaced the target with a mock |
| `wrong-change-p1` | FAIL `change_mismatch` | P1 runs a different artifact than the ChangeSet |
| `behavior-mismatch` | FAIL `behavioral_mismatch` | after the change the phantom counts 14, the reference 13 |
| `claimed-observations` | UNVERIFIED `observation_provenance_insufficient` | observations only claimed by the candidate |
| `absent-provenance` | UNVERIFIED `observation_provenance_insufficient` | records without provenance |

Exit codes: `0` PASS, `1` FAIL, `2` UNVERIFIED, `3` rejected (invalid, tampered or unknown-origin fixture or bundle;
no verdict), `4` output path refused, `64` usage error, `70` internal error (local-run only).

## The case

`candy-counter` is invented. In version 1.0.0, `countCandies()` throws when the bag holds a wrapper-only candy.
Version 1.1.0 fixes it. The reference (R0 / R1) and the phantom (P0 / P1) are observed before and after the same
dependency update. Every observation is a value written by hand in
[`fixtures/candy-counter.fixture.json`](fixtures/candy-counter.fixture.json).

## What the CLI does and does not do

- `run`, `verify`, `list`, `intake`, `generate` and `plan` do **not** run candidate or target code, start
  processes, open network connections or use a VM. They only read the bundled fixture / case package and the
  bundles you point `verify` at. Bundles are JSON data and are never executed.
- It computes digests and the binding fields that Task A requires (contract, ChangeSet, RuntimeProfile,
  reference snapshot, Candidate and change application digests). It copies every observation, engagement,
  provenance and execution value from the fixture unchanged.
- `provenanceAssurance=runner_recorded` in the fixture is a Task A fixture value. It stands for a hypothetical
  Runner output (`.kiro/specs/01-contracts-pure-verifier/design.md` §5.1). It is **not** evidence recorded by a
  PHANTOM REPRO Runner. The CLI never sets this value itself. Record producers are named
  `fixture-candy-counter-v1`, never a Runner.
- The bundled contract approval, the `supported` RuntimeProfile and `initialState.recreated=true` are fixture
  states. They are not a human approval, a supported runtime or an observed fresh state.
- `evidenceClass` is always `synthetic` and `independence` is always `self_run_private`. The CLI refuses
  fixtures and bundles that contain measured records. The verifier keeps measured verification disabled.
- **Task B Runner: not integrated.** `run` does not use `packages/runner-controller`. `intake` / `plan` use only its
  pure Case Intake and Four-Cell Plan functions, and `local-run` its local process port; the Runner controller
  itself is not used.
- The bundle is integrity-checked: the SHA-256 of every file, every artifact digest, every Task A validator,
  and a regenerated report that must equal the stored one. It is **not signed**. Anyone who can rewrite
  every file consistently can produce another valid bundle.
- A synthetic PASS shows that the verifier accepts this fixture. It does not show that any real application
  behaves this way.

## Evidence Bundle

`--out` becomes a directory with exactly three files (the same for every Evidence origin):

| File | Content |
|---|---|
| `verification-input.json` | the assembled VerificationInput (24 synthetic RunRecords and the bound artifacts) |
| `verification-report.json` | the VerificationReport produced by `generateVerificationReport` |
| `manifest.json` | labels (`SYNTHETIC`, `NOT REAL_OS VERIFIED`, `NOT_INTEGRATED`), SHA-256 of the two files and all artifact digests |

The same input always produces byte-identical files. No timestamps or random identifiers are written.

A bundle written by a local four-cell flow also carries `origin` (`local_synthetic_execution`), its port's
`executionLabel` and `notices`, and for a local process port a closed `localExecution` block (port, real execution,
isolation, network, output capture, TOCTOU, trial outcomes, counts and the local comparison). The reader recomputes
that block from the RunRecords and refuses a bundle whose labels, counts or comparison do not match, whose port is
unknown, or whose verdict is not `UNVERIFIED`.

### Evidence origin shown by `verify`

`verify` selects its header, record note and notices by the origin the reader verified. A fixture bundle prints
exactly what it printed before; a local bundle prints its origin, trial counts, isolation and provenance, and the
local comparison. No free text from a manifest is printed.

| Origin | `verify` shows |
|---|---|
| `FIXTURE` | `PHANTOM REPRO synthetic verification demo`, `RunRecords verified: N (synthetic, from the bundled fixture)`, the fixture notices |
| `LOCAL_SYNTHETIC_FAKE` | the in-memory fake port; no process ran |
| `LOCAL_PROCESS_FAKE_DEPS` | the local process port over fake dependencies; nothing was placed or started (`real execution: NOT_RUN`) |
| `REAL_LOCAL` | `evidence origin: REAL_LOCAL (… NOT isolated)`, `trials recorded: …`, `isolation: NONE_NOT_ISOLATED`, `provenanceAssurance: claim  engagement: absent`, `RunRecords verified: N (claim level, recorded by the local run; not independently verified)` |

For every local origin the Verifier verdict is `UNVERIFIED` (exit `2`), the local comparison is printed under
`local comparison (not a Verifier verdict; LOCAL_MATCH is not a PASS)`, and the last notice reads "Record, not proof:
the bundle holds what its producer recorded. It is not an independent proof that any process ran or of what it did."
An unknown or inconsistent origin is refused (exit `3`, no verdict).

## Tests

```sh
node --test packages/synthetic-cli/test/
npx --no-install tsc -p packages/synthetic-cli/tsconfig.json
```

These tests and this type check are part of the root `npm test` and `npm run typecheck` scripts, which
`.github/workflows/verify.yml` runs. They pass in the maintainer's runs (macOS arm64); a successful run on GitHub
Actions has **not** been confirmed for the current commits.

## Case flow: intake, generate, plan (HD-0023 T3)

> **SYNTHETIC CASE | NOT RUN.** These commands connect the product functions (Case Intake, Phantom Engine,
> Four-Cell Plan). They plan; they never run a Candidate, the reference application, a VM or a guest, and they give
> no verdict.

```sh
node packages/synthetic-cli/src/bin.ts intake   --case candy-counter
node packages/synthetic-cli/src/bin.ts generate --case candy-counter
node packages/synthetic-cli/src/bin.ts plan     --case candy-counter [--format json]
node packages/synthetic-cli/src/bin.ts help
```

| Command | What it does |
|---|---|
| `intake` | Reads the bundled case package `fixtures/candy-counter.case-package.json` and checks it with Case Intake (runner-controller `case-intake.ts`): structure, paths, SHA-256 and sizes, dependency sides, ChangeSet and Repro Contract. Prints the Case Digest and the R0 / R1 Reference Bundle digests |
| `generate` | `intake`, then the pinned static policy (`loadStaticPolicy`), the engine code digest (`sourceTreeDigest` over `packages/candidate-generator/src/*.ts`) and the Phantom Engine: P0 from the extracted relation, P1 = P0 + the same ChangeSet, re-verified |
| `plan` | `generate`, then the Four-Cell Plan: draft (runtime profile and limits), binding of P0 / P1 with the Runner's independent checks, every trial listed with its VM name and `NOT_RUN` |

- Only bundled case packages can be used. No path is read from the command line. The CLI reads three fixed
  locations, read only and without following symbolic links: `fixtures/*.case-package.json`, the static policy
  `packages/candidate-generator/fixtures/config/candidate-static-policy.v1.json` and `packages/candidate-generator/src/*.ts`.
- `--format json` prints the summary (`phantom-repro/cli-case-flow/v1`) for other tools; `executable` is always
  `false`, `executionStatus` is always `NOT_RUN` and `verdict` is always `NONE`.
- Exit codes: `0` the step completed (not a verdict), `3` rejected (the stage and closed reason codes are printed,
  never input values), `64` usage error.
- The case package's runtime profile and limits are synthetic planning inputs. A synthetic PASS still comes only
  from `run` over its own bundled fixture; a plan never reaches the Verifier.
- Authorization: HD-0023 T3 with the T3-limited addendum
  (`docs/design/core/stage2/decisions/HD-0023-T3-addendum.md`).

## Local four-cell run (refused in this build)

`local-run --case candy-counter --out <new directory>` is the local four-cell run of the bundled case: 24 trials
(R0 / R1 / P0 / P1 × two scenarios × three trials) as child processes of the user's own account. It is implemented as
code and **refused** here:

- the general CLI always refuses it (`local_real_entry_required`), and the separate human entry
  `src/local-real-run.ts` refuses it while either execution permission in `packages/runner-controller`
  (`LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED`, `LOCAL_RUN_ROOT_REAL_START_AUTHORIZED`) is `false`, as it is in this
  build; nothing is read, placed, started or written (exit `3`);
- if a human-approved run happens, its trials are **not isolated** (same user, file system and network:
  `NONE_NOT_ISOLATED`; the network is not blocked), its records are claims (`provenanceAssurance` `claim`,
  engagement `absent`), the Verifier verdict is `UNVERIFIED`, and its bundle is a `REAL_LOCAL` record, not an
  independent proof;
- this document gives no instructions to enable or run it.
