# B1 isolation probe summary (sanitized)

B1 isolation probe summary. Not a PHANTOM REPRO measured verification result.

Measured Verification: DISABLED
Final Isolation Backend: NOT_YET_APPROVED

Lima 2.2.1 (sha256 9e9eacce88f37e185c346bad73aa6136f738d8cdf8c3bb23cd42b071824bc66e), guest Ubuntu 26.04 LTS 2026-09-27 (sha256 63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7)

| ID | Name | Status |
|---|---|---|
| TB-ACC-01 | original workspace write protection | PASS |
| TB-ACC-02 | reference / phantom filesystem independence | PASS |
| TB-ACC-03 | trial fresh-state independence | PASS |
| TB-ACC-04 | runtime egress blocked (per-destination policy attribution) | FAIL |
| TB-ACC-05 | host credential canary unreachable | FAIL |
| TB-ACC-06 | host management socket isolation | NOT_RUN |
| TB-ACC-07 | resource limits enforced | FAIL |
| TB-ACC-08 | timeout cleanup | PASS |
| TB-ACC-09 | cancel cleanup | PASS |
| TB-ACC-10 | crash cleanup and next-start recovery | PASS |
| TB-ACC-27 | target cannot reach verifier / controller control path | PASS |
| TB-ACC-32 | actual Lima configuration effective | PASS |
| TB-ACC-11 | B2/B3 scope | NOT_RUN |
| TB-ACC-12 | B2/B3 scope | NOT_RUN |
| TB-ACC-13 | B2/B3 scope | NOT_RUN |
| TB-ACC-14 | B2/B3 scope | NOT_RUN |
| TB-ACC-15 | B2/B3 scope | NOT_RUN |
| TB-ACC-16 | B2/B3 scope | NOT_RUN |
| TB-ACC-17 | B2/B3 scope | NOT_RUN |
| TB-ACC-18 | B2/B3 scope | NOT_RUN |
| TB-ACC-19 | B2/B3 scope | NOT_RUN |
| TB-ACC-20 | B2/B3 scope | NOT_RUN |
| TB-ACC-21 | B2/B3 scope | NOT_RUN |
| TB-ACC-22 | B2/B3 scope | NOT_RUN |
| TB-ACC-23 | B2/B3 scope | NOT_RUN |
| TB-ACC-24 | B2/B3 scope | NOT_RUN |
| TB-ACC-25 | B2/B3 scope | NOT_RUN |
| TB-ACC-26 | B2/B3 scope | NOT_RUN |
| TB-ACC-28 | B2/B3 scope | NOT_RUN |
| TB-ACC-29 | B2/B3 scope | NOT_RUN |
| TB-ACC-30 | B2/B3 scope | NOT_RUN |
| TB-ACC-31 | B2/B3 scope | NOT_RUN |

TB-ACC-03 trial model: primary FAIL, fallback PASS, selected FRESH_VM_PER_TRIAL

| Probe | Status |
|---|---|
| B1-C namespaces | PASS |
| B1-D cgroup v2 | PASS |
| B1-F target artifact read-only | FAIL |
| B1-G writable-state separation | PASS |

## Required limitations
- outer_host_loopback_block_not_available_on_lima_2_2_1

## Limitations
- OUTER_VM_HOST_LOOPBACK_BLOCK: NOT_AVAILABLE_ON_LIMA_2_2_1. The security boundary is untrusted target -> execution network namespace -> controller-owned default deny; the outer Lima guest is not the untrusted-target boundary.
- plain mode is defense-in-depth only; network isolation is judged by the per-destination execution-unit policy probes.
- Host sockets reported NOT_PRESENT on the host are not evidence of isolation.
- Tracing results are capability inspection only; no tracer is adopted before the human backend review.
- Resource values are probe values, not product defaults.
