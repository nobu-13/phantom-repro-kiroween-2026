# Phantom Studio known limitations

## Product scope (not implemented or disabled)

| Area | State | Reason |
|---|---|---|
| Phantom generation from a real application | Not implemented | Generate (development build only) plans the one bundled synthetic case with the deterministic Phantom Engine; nothing runs, no verdict. In a packaged app Generate is disabled (the case data is not packaged) |
| Task B Runner integration, trial execution, re-run of R0/R1/P0/P1 | Not integrated | "Run the four cells" and re-run stay disabled with their reasons; Studio never starts a process |
| REAL_OS execution and REAL_OS verified evidence | Not authorized | denied without exception |
| Measured verification / measured PASS | Disabled | Verifier policy and `measured_pass` denied |
| Sharing, ShareManifest, public summary, share approval | Not authorized | `sharing`, `public_verification_summary_generation` denied |
| Evidence export outside the bundle folder | Not authorized | `file_access_outside_user_selected_bundle_settings_or_saved_draft` |
| Recipient side (load a shared phantom and re-run it, baseline §10.3-5) | Not implemented | needs sharing and the Runner |
| Auto update, telemetry, crash upload | Not implemented on purpose | denied |

## Acceptance requirements (baseline v1.0 §11, 33 items)

Full matrix: [requirements-traceability.md](requirements-traceability.md).

The Studio client contributes to, but does not complete, these requirements:

| ID | Contribution | State |
|---|---|---|
| F-03 private use without sharing | Verification result stays visible when sharing is not available | Implemented, Tested (component) |
| F-05 unsupported profile explained | Disabled actions and capability list state their reasons | Implemented for this build; real profile preflight Not implemented |
| E-01 missing evidence not PASS | Missing trials / observations flagged; status only from the Verifier | Implemented, Tested |
| E-02 display bound to the same run | View carries report digest, manifest SHA-256, session id from the same read | Implemented, Tested |
| E-03 private comparison not called independent proof | `self_run_private` and limitations shown | Implemented, Tested |
| U-01 first use without help | Home entry points and next steps | Implemented; user study Not run |
| U-02 understanding original vs phantom | Reference copy / phantom / Verifier separated | Implemented; user study Not run |
| U-03 cancel, resume, failure reasons | Cancel keeps state; refusals explained; re-verify | Implemented, Tested; user study Not run |
| U-04 keyboard and non-colour results | Keyboard tabs, dialogs, focus, text + shape statuses, axe-core | Implemented, Tested (happy-dom); real-browser check Not run |

All F-01/F-02/F-04, R-01–R-10, S-01–S-05, P-01–P-05 and D-01 depend on the Runner, generator, sharing or
REAL_OS execution and remain open.

## Evidence-origin limitations

- Studio shows the Evidence origin that the bundle reader verified (`FIXTURE`, `LOCAL_SYNTHETIC_FAKE`,
  `LOCAL_PROCESS_FAKE_DEPS`, `REAL_LOCAL`); an unknown or inconsistent origin is refused. It cannot tell whether a
  bundle was really produced as its labels say: bundles are integrity-checked but **not signed**, and a consistently
  rewritten bundle (for example a fake-dependency bundle relabelled as `REAL_LOCAL`) is accepted by the reader.
- A `REAL_LOCAL` bundle records local child processes of the user's account that were **not isolated**
  (`NONE_NOT_ISOLATED`); its observations are `provenanceAssurance` `claim` with engagement `absent`. It is a record,
  not an independent proof, and its Verifier verdict is always `UNVERIFIED`.
- `LOCAL_MATCH` compares recorded values only. It is not a Verifier verdict, not measured and not REAL_OS verified.
- Process tracking, process residue and run-host details are not part of a bundle and are not shown.
- The notices of a fixture bundle are Studio's own constants (the reader does not check them); a local bundle's
  notices are its port's notices, checked by the reader.

## Technical limitations

- GUI E2E: human runs passed 24/24 at `bed94a3` and `6efac08`, and 27/27 on the uncommitted WP-5 tree (Phase 5 and round 4) over
  HEAD `1ce865a` on 2026-12-01 ([gui-acceptance.md](gui-acceptance.md)). It has **not been run on a committed WP-5
  tree**, on another machine or on a packaged app. AC-P3 / AC-P5 are measurements without a threshold (U-4).
  Packaging and installation have never been run. Runtime security (CSP enforcement, request filtering, sender
  frames, sandbox) is checked by pure-function tests and static scans, and in the real window only by the human E2E
  runs (G-01, G-02).
- Fixed by WP5-CLOSURE-AMENDMENT-20261201: the Reference panel titles an internal read failure such as
  `bundle_read_failed` "Bundle could not be read" (ERROR, WP-5 HD-B2) and keeps "Bundle refused" for other reader
  refusals. Covered by a Vitest test (human run, 474 / 474); not shown in a screenshot.
- happy-dom has no layout engine: colour contrast is checked on the design tokens, not on rendered pixels; the
  responsive layout is checked statically (CSS breakpoints), not rendered.
- Visual match with `phantom-studio-approved.png` is NOT_PROVEN (human screenshots reviewed at 88/100 at `6efac08`,
  not final-accepted; the screenshots are not committed). Known visual differences: an action row is added
  under the title (real controls); disabled actions show their reasons inline; the composite's sample text
  (`linux/amd64 (container)`, `status SUCCESS`, `trace.strace`) is replaced by real bundle data or honest empty
  states; the navigation logo text shows `PHANTOM REPRO` instead of `Kiroween 2026` until a human decides.
- The Target & Conditions draft is not a ReproContract and cannot be converted into one in this build.
- Only the Latin subsets of the fonts are bundled; Japanese text falls back to system fonts.
- Bundles are integrity-checked, not signed.
- Windows and Linux packaging targets are declared but not built or tested.
