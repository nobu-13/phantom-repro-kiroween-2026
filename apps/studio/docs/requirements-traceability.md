# Requirements traceability (baseline v1.0 §11, all 33 acceptance tests)

The acceptance tests are product-level. The Phantom Studio client implements none of them completely on its own.
"Studio contribution" names what the client does; "Evidence" names the test that shows it; "Open" is what still
blocks the requirement. States: **Open** (not met), **Partial** (client side done, product side open),
**Client-ready** (client part met and tested; product-level confirmation still needed).

| ID | Requirement (short) | Studio contribution | Evidence | Open | State |
|---|---|---|---|---|---|
| F-01 | Public apps are not refused | Draft accepts any npm target; no private-only rule | `test/shared/draft.test.ts` | Generator, Runner, real input | Open |
| F-02 | Update comparison for healthy apps | "Compare before / after" draft entry | `screens.test.tsx` (entry points) | Runner, four-cell execution | Partial |
| F-03 | Private use without share approval | Verification result stays visible; sharing separate | `screens.test.tsx` (Share Review), G-05 | Real verification run | Partial |
| F-04 | Logs alone never become success | No fabricated environment; Trace empty, executed 0 | `screens.test.tsx` (Trace), G-05 | Runner, source acquisition | Partial |
| F-05 | Unsupported profile explained before run | Disabled actions and capability list give reasons | `studio.test.tsx`, G-04 | Runtime profile preflight | Partial |
| R-01 | R0/P0 correspondence | Shows Verifier axis A1 | `bundle-adapter.test.ts` (variants) | Measured R0/P0 runs | Open |
| R-02 | R1/P1 correspondence | Shows axis A2 | same | Measured R1/P1 runs | Open |
| R-03 | Delta preserved | Shows axis A3 and delta vocabulary | same | Measured runs | Open |
| R-04 | Mocked target rejected | Shows FAIL `target_was_mocked` from the Verifier | `bundle-adapter.test.ts`, G-08 | Real candidates | Partial |
| R-05 | Fixed-output candidate rejected | Displays whatever the Verifier reports | — | Generator, controls on real runs | Open |
| R-06 | Over-normalisation not success | — | — | Contract normalisation on real data | Open |
| R-07 | Fresh initial state per trial | Shows `initialState` only as fixture-declared | — | Runner (B2) | Open |
| R-08 | Contract tampering refused | Reader refuses tampered bundles (REJECTED) | `bundle-adapter.test.ts`, G-10 | Generator-side isolation | Partial |
| R-09 | Unstable reference not accepted | Planned vs recorded trials shown | `screens.test.tsx` (missing trials) | Measured repeated runs | Open |
| R-10 | Unmappable patch is unsupported | Shows `change_mismatch` from the Verifier | `bundle-adapter.test.ts` (wrong-change-p1) | Change mapping on real code | Open |
| S-01 | Original environment unchanged | Studio writes only user-chosen drafts and its settings | `ipc-handlers.test.ts`, `boundary.test.ts`, G-11 | Runner isolation (B2) | Partial |
| S-02 | Forbidden egress fails, distinguished | Client blocks all non-app requests | `security.test.ts`, G-02 | Runner egress control | Partial |
| S-03 | Credentials not inherited | Studio reads no credentials; draft refuses `.env/.ssh/.aws/.git` | `draft.test.ts`, `boundary.test.ts` | Runner credential isolation | Partial |
| S-04 | Copies separated | — | — | Runner / VM separation | Open |
| S-05 | Cancel / abnormal end cleaned up | Dialog cancel keeps state; clean app exit | G-07, G-17 | Runner cancellation | Partial |
| P-01 | Secret strings block publication | — | — | Share inspection | Open |
| P-02 | Forbidden structures block sharing | — | — | Share inspection | Open |
| P-03 | Archives and logs inspected | — | — | Share inspection | Open |
| P-04 | Stale approval refused | Approvals never created; prerequisite shown absent | `screens.test.tsx` (Share Review) | ShareManifest + approval | Open |
| P-05 | Unchecked third-party code back to review | License review shown "not run" | same | License inspection | Open |
| E-01 | Missing evidence never success | Status only from the Verifier; missing trials/observations flagged; a local bundle is always shown with the Verifier's UNVERIFIED and its local comparison as "not a Verifier verdict" | `status.test.ts`, `screens.test.tsx`, `studio.test.tsx` (WP-1) | Measured evidence | Client-ready |
| E-02 | Display, artifacts and verdict bound to one run | View carries report digest, manifest SHA-256 and session id from one read; TOCTOU guard | `bundle-adapter.test.ts` | Runner run IDs, UI/CLI shared run record | Client-ready |
| E-03 | Private comparison not called independent proof | `self_run_private` and limitations shown; `REAL_LOCAL` shown as a claim-level record ("Record, not proof", engagement absent, not isolated) | `screens.test.tsx`, `bundle-adapter.test.ts` (WP-1) | — (product wording) | Client-ready |
| U-01 | First use without help | Home entry points, next steps | G-03 | User study | Partial |
| U-02 | User knows where things run | Reference copy / phantom / Verifier separated, "not run" steps | `studio.test.tsx` | User study | Partial |
| U-03 | Cancel, resume, failure reasons understood | Cancel keeps state, refusals explained, re-verify | `studio.test.tsx`, G-07, G-10 | User study, Runner resume | Partial |
| U-04 | Keyboard operation; results not by colour only | Keyboard, focus, text+shape statuses, axe-core | `a11y.test.tsx`, G-14 | Real-browser accessibility review | Client-ready |
| D-01 | Shared phantom runs elsewhere without secrets | — | — | Sharing, recipient side, Runner | Open |

Totals (33): Client-ready 4, Partial 13, Open 16. No requirement is complete at product level.
Candidate Generator, Runner integration, REAL_OS reproduction, measured verification and the sharing workflow
remain required and are not replaced by the client.
