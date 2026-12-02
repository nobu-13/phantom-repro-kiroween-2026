// Fixed labels of the synthetic verification demo (Authorization SYNTHETIC_PRODUCT_E2E_CLI_CODE_ONLY).
// The CLI is a synthetic demo over the existing Verifier. It is not a product end-to-end run, it is not
// integrated with the Task B Runner, and nothing it prints or writes is measured or REAL_OS verified evidence.

export const CLI_ID = 'phantom-repro-synthetic-cli';
export const CLI_VERSION = '0.1.0';
export const BUNDLE_FORMAT = 'phantom-repro-synthetic-bundle/v1';
export const FIXTURE_FORMAT = 'phantom-repro-synthetic-fixture/v1';

export const SYNTHETIC_LABEL = 'SYNTHETIC';
export const REAL_OS_LABEL = 'NOT REAL_OS VERIFIED';
export const RUNNER_INTEGRATION = 'NOT_INTEGRATED';

export const NOTICES = Object.freeze([
  'SYNTHETIC: every RunRecord comes from a bundled, hand-written static fixture. No application, Runner, process or VM ran.',
  'NOT REAL_OS VERIFIED: no real operating system execution was performed or observed.',
  'The provenance values in the fixture are Task A fixture values for a hypothetical Runner output. They are not evidence recorded by a PHANTOM REPRO Runner and are not measured evidence.',
  'Task B Runner: not integrated. This demo does not use packages/runner-controller.',
  'The bundle is integrity-checked (SHA-256, artifact digests, report regeneration). It is not signed: whoever can rewrite every file consistently can produce another valid bundle.',
  'A synthetic PASS shows that the Verifier accepts this fixture. It does not show that any real application behaves this way.',
]);

// Exit codes. 0–2 mirror the overall verdict of run / verify; the others mean that no verdict was produced.
export const EXIT = Object.freeze({
  PASS: 0,
  // intake / generate / plan: the step completed. It is not a verdict (nothing ran).
  COMPLETED: 0,
  FAIL: 1,
  UNVERIFIED: 2,
  REJECTED: 3,
  OUTPUT_REFUSED: 4,
  USAGE: 64,
  // WP-M1-L2 Stage 2A-A1: an unknown error of the asynchronous local-run (never 0; no verdict).
  INTERNAL_ERROR: 70,
});

// intake / generate / plan (HD-0023 T3): the case flow over the product functions. It plans; it never runs anything.
export const CASE_FLOW_LABEL = 'SYNTHETIC CASE | NOT RUN | NOT REAL_OS VERIFIED';
export const CASE_FLOW_NOTICES = Object.freeze([
  'NOT RUN: no Candidate, reference application, VM or guest was started. The plan is executable=false and every trial is NOT_RUN.',
  'No verdict: a plan has no RunRecord, so there is nothing to verify. A PASS can only come from the run command over its bundled synthetic fixture.',
  'SYNTHETIC CASE: the bundled case package is the invented candy-counter case. Its runtime profile and limits are synthetic planning inputs.',
  'The source licence is recorded as declared, not verified. The static policy and the engine code digest were read from fixed repository files.',
]);

// WP-M1-L1 (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_CODE_ONLY): the local synthetic four-cell flow. Its RunRecords come
// from the answers of a local execution port (in this scope only the in-memory FAKE port of the tests exists), at claim
// level; the Verifier's verdict over them stays UNVERIFIED. The local comparison is a separate display, never a verdict.
export const LOCAL_SYNTHETIC_ORIGIN = 'local_synthetic_execution' as const;
export const LOCAL_SYNTHETIC_FLOW_LABEL = 'LOCAL_SYNTHETIC_EXECUTION | NOT ISOLATED | NOT REAL_OS VERIFIED | NOT MEASURED';
export const LOCAL_SYNTHETIC_NOTICES = Object.freeze([
  'LOCAL_SYNTHETIC_EXECUTION: the RunRecords come from the answers of a local execution port for the bundled candy-counter case only. In this build only the in-memory FAKE port of the tests exists; the real execution is NOT_RUN.',
  'NOT ISOLATED: a local run would be a child of the user\'s own account (same user, file system and network). Runtime flags are not an OS sandbox.',
  'Claim level: every observation is provenanceAssurance claim and the engagement is absent (no independent observer). The Verifier is not changed and its verdict over these records is UNVERIFIED.',
  'The local comparison of R0 / R1 / P0 / P1 shows what was observed. It is not a Verifier PASS or FAIL, not measured and not REAL_OS verified.',
  'The bundle is integrity-checked (SHA-256, artifact digests, report regeneration). It is not signed.',
]);

// WP-M1-L2 Stage 2A (MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2A_CODE_ONLY): the local process flow. The RunRecords
// come from the local process port: over fake dependencies in the tests (LOCAL_PROCESS_FAKE_DEPS, nothing ran) or over
// the real dependencies (REAL_LOCAL: child processes of the user's own account, refused while either execution
// permission is false). The manifest carries the closed localExecution block below; the Verifier stays UNVERIFIED.
export const LOCAL_EXECUTION_SUMMARY_FORMAT = 'phantom-repro/local-execution-summary/v1' as const;
export const LOCAL_PROCESS_FLOW_LABEL = 'SYNTHETIC | LOCAL_PROCESS_NOT_ISOLATED | NONE_NOT_ISOLATED | NOT_REQUIRED_NOT_BLOCKED | UTF8_DECODED_TEXT | TOCTOU NOT_PROVEN | NOT MEASURED';
export const LOCAL_PROCESS_FAKE_DEPS_FLOW_LABEL = 'SYNTHETIC | LOCAL_PROCESS_FAKE_DEPS | NOT RUN | NOT ISOLATED | NOT MEASURED';
const LOCAL_PROCESS_COMMON_NOTICES = [
  'Claim level: every observation is provenanceAssurance claim and the engagement is absent (no independent observer). The Verifier is not changed and its verdict over these records is UNVERIFIED.',
  'The local comparison (LOCAL_MATCH / LOCAL_DIFFER / LOCAL_INCOMPLETE) shows what was observed. It is not a Verifier PASS or FAIL, not measured and not REAL_OS verified.',
  'UTF8_DECODED_TEXT: the output is the supervisor\'s UTF-8 text re-encoded, not the raw bytes.',
  'The bundle is integrity-checked (SHA-256, artifact digests, report regeneration, the local summary recomputed from the records). It is not signed: whoever can rewrite every file consistently can produce another valid bundle.',
];
export const LOCAL_REAL_NOTICES = Object.freeze([
  'LOCAL_PROCESS_NOT_ISOLATED: every trial of the bundled candy-counter case ran as a child process of the user\'s own account (same user, file system and network): NONE_NOT_ISOLATED.',
  'NOT_REQUIRED_NOT_BLOCKED: the case needs no network; the network was not blocked. TOCTOU NOT_PROVEN: the placed files were read back before the start, but a change between the read-back and the runtime reading them is not excluded.',
  ...LOCAL_PROCESS_COMMON_NOTICES,
]);
export const LOCAL_PROCESS_FAKE_DEPS_NOTICES = Object.freeze([
  'LOCAL_PROCESS_FAKE_DEPS: the local process port ran over fake file system, process and clock dependencies. Nothing was placed or started; the real execution is NOT_RUN.',
  'A real run would not be isolated (NONE_NOT_ISOLATED) and its network would not be blocked (NOT_REQUIRED_NOT_BLOCKED).',
  ...LOCAL_PROCESS_COMMON_NOTICES,
]);
