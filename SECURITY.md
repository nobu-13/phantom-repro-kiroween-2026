# Security Policy

PHANTOM REPRO is pre-release software under active development. Only the latest state of the default branch is
supported. There are no released versions yet.

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's private vulnerability reporting for this repository
(**Security → Report a vulnerability**). Do not open a public issue or pull request that contains vulnerability
details, credentials, personal data or private code.

Please include: the affected file or component, the commit you tested, steps to reproduce with synthetic data, and
the impact you expect. You will receive an acknowledgement when the report has been read; there is no guaranteed
response time for this pre-release project.

If you believe a credential-shaped string in this repository is a live credential, report it privately in the same
way and do not test it.

## Security boundary (current state)

What the code enforces today:

- **No real process execution by default.** Real transports, real execution gates and production capabilities are
  disabled by constants in code. The HS-01 execution entry refuses `REAL_OS` mode unconditionally; only fake
  operations run in the product tests. `REAL_OS_VERIFIED` evidence issuance always refuses. The production execution
  gate (Gate 3) is `NO-GO` and Production Binding is disabled.
- **Local four-cell run refused.** The CLI `local-run` (and its human entry `packages/synthetic-cli/src/local-real-run.ts`)
  is refused while either execution permission in `packages/runner-controller`
  (`LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED`, `LOCAL_RUN_ROOT_REAL_START_AUTHORIZED`) is `false`, as it is now. Such a
  run would **not be isolated**: its trials would be child processes of the user's own account, with the same file
  system and network. Its bundle (`REAL_LOCAL`) is a claim-level record, not an independent proof, and is always
  `UNVERIFIED`.
- **Evidence Bundles are integrity-checked, not signed.** The reader recomputes every digest and regenerates the
  report; anyone who rewrites every file consistently can produce another valid bundle, including a relabelled one.
- **Phantom Studio** runs a sandboxed renderer (context isolation, no Node.js integration, CSP, typed IPC with
  validated channels); it reads only folders and drafts the user selects and its own settings, and starts no
  process.
- **No measured verification.** Measured verification is disabled; synthetic results are labelled as synthetic and
  are never promoted to measured or real-OS evidence.
- **Workflows.** `.github/workflows/verify.yml` runs the tests with `contents: read`, no secrets, actions pinned by
  commit SHA. `.github/workflows/os-lifecycle-harness.yml` is manual-only, permission-less and statically disabled
  (`if: false`).
- **Test-only confinement.** The B1 / B2 Entry tool tests put `curl` / `wget` stubs first on `PATH`, and the locally
  run B2 Entry fixtures run under a test-only write guard: an in-process check of `node:fs` that refuses writes
  outside the test's temporary directories. It is **not OS-level isolation** and covers neither native code nor
  non-Node.js child processes.
- **Host probes are human-gated.** `tools/b1` and `tools/b2-entry` scripts verify pinned asset digests, require
  explicit authorization flags bound to a reviewed commit, and write raw records only to the git-ignored
  `.phantom-private/`. Only sanitized, human-reviewed summaries are committed under `docs/evidence/`.

What is **not** claimed:

- That the product is safe or correct, or that isolation is complete (see the limitations recorded in
  `docs/evidence/`).
- That a `REAL_LOCAL` bundle, a `LOCAL_MATCH` comparison or any synthetic PASS proves how a real application behaves.
- Network isolation of GitHub-hosted runners, or that the OS applied the child working directory (`NOT_PROVEN`).
- That the GitHub Environment protection for the disabled workflow is configured: it is a repository setting that
  must be verified by the maintainer before that workflow could ever be enabled.

## Test data

Tests are meant to use synthetic data only. Some tests contain credential-shaped strings (an AWS access key ID
format and a GitHub token format) as inputs that the sanitizers must reject. No AWS secret access key appears in
those test files in any version of the history. Whether the AWS-format value corresponds to a real access key ID has
not been verified, so treat it as unverified, not as a known-fictitious value. Secret scanners may report it.
