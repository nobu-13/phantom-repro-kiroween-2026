# B2 Entry Closure summary (sanitized)

- evidenceClass: `measured_actual_host_probe`
- runId: `b2e-20261105T025842Z-84267`
- harnessCommit: `c46051b0f80a22567c917fcb124e01527c2d7554`
- authorizedHarnessCommit: `c46051b0f80a22567c917fcb124e01527c2d7554` (Human-approved; equal to harnessCommit)
- decisionState: `HUMAN_REVIEW_REQUIRED`
- Measured Verification: `DISABLED`
- B2 Product Implementation: `NOT_AUTHORIZED`
- Required limitation: `outer_host_loopback_block_not_available_on_lima_2_2_1`
- Backend: Lima 2.2.1, APPROVED_CONFIGURATION_CONFIRMED, VM cleanup ALL_DELETED, harness target access TARGET_READABLE_NONWRITABLE_CONFIRMED

## EC-01 Node.js runtime pin

- pin: `node-v26.13.0-linux-arm64.tar.gz` sha256 `439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791`
- result: `VERIFIED_IN_GUEST` (HUMAN_REVIEW_REQUIRED)

## EC-02 Engagement tracer comparison

| field | strace | fanotify | inotify |
|---|---|---|---|
| availability | AVAILABLE | AVAILABLE | AVAILABLE |
| authoritative_candidate | YES | YES | NO |
| lineage_attribution | YES | YES | NO |
| lineage_reliability | TRACED | PIDFD | NOT_APPLICABLE |
| exact_path_attribution | YES | NO | NO |
| artifact_digest_binding | PATH_TO_MANIFEST_WITH_CONTROLLER_DIGEST_CHECK | CONTENT_DIGEST_PER_EVENT | PATH_TO_MANIFEST_WITH_CONTROLLER_DIGEST_CHECK |
| target_forgery_resistance | YES_WITH_LIMITATION | YES_WITH_LIMITATION | NO |
| path_shadow_evaluation | ATTACK_PRECONDITION_BLOCKED | ATTACK_PRECONDITION_BLOCKED | ATTACK_PRECONDITION_BLOCKED |
| path_shadow_resistance | NOT_MEASURED | NOT_MEASURED | NOT_MEASURED |
| unrelated_process_separation | YES | YES | INCONCLUSIVE |
| mock_artifact_separation | YES | YES | YES |
| observer_effect | NONE_OBSERVED | NONE_OBSERVED | NONE_OBSERVED |
| required_privilege | ROOT_PTRACE | ROOT_CAP_SYS_ADMIN | ROOT_OR_READ |
| operational_complexity | {"kind":"TRACE_TEXT_PARSING","medianObserverOverheadMs":159} | {"kind":"PYTHON_CTYPES_SYSCALL_LISTENER","medianObserverOverheadMs":0} | {"kind":"PYTHON_CTYPES_SYSCALL_LISTENER","medianObserverOverheadMs":0} |
| failure_behavior | FAIL_CLOSED_CONFIRMED | FAIL_CLOSED_CONFIRMED | NOT_APPLICABLE |
| result | CANDIDATE_WITH_LIMITATION | CANDIDATE_WITH_LIMITATION | SUPPLEMENTAL_ONLY |

selectedMethod: `null` (HUMAN_REVIEW_REQUIRED)

## EC-03 Resource policy measurement

| resource | candidateSafeDefault | candidateHardMaximum | candidateUserConfigurableRange | failureMode |
|---|---|---|---|---|
| memory | 128 MiB (CANDIDATE) | 512 (CANDIDATE) | [64, 512] (CANDIDATE) | RESOURCE_LIMIT(memory) -> interrupted |
| pids | 64 count (CANDIDATE) | 128 (CANDIDATE) | [16, 128] (CANDIDATE) | RESOURCE_LIMIT(pids) -> interrupted |
| cpu | 100 percent (CANDIDATE) | 100 (CANDIDATE) | [25, 100] (CANDIDATE) | slower only; ends as TIMEOUT when the wall clock is reached |
| disk | 64 MiB (CANDIDATE) | 256 (CANDIDATE) | [16, 256] (CANDIDATE) | RESOURCE_LIMIT(disk) -> interrupted |
| stdout | 1048576 bytes (CANDIDATE) | 8388608 (CANDIDATE) | [65536, 8388608] (CANDIDATE) | RESOURCE_LIMIT(output) -> interrupted; dependent extractors extractor_failed |
| stderr | 1048576 bytes (CANDIDATE) | 8388608 (CANDIDATE) | [65536, 8388608] (CANDIDATE) | RESOURCE_LIMIT(output) -> interrupted; dependent extractors extractor_failed |
| wall | 5 seconds (CANDIDATE) | null (NOT_MEASURABLE_IN_ENTRY_CLOSURE) | null (NOT_MEASURED) | TIMEOUT -> interrupted |
| grace | 1 seconds (CANDIDATE) | 2 (CANDIDATE) | [1, 2] (CANDIDATE) | TERM then cgroup kill after the grace period; TIMEOUT -> interrupted |

- valid / invalid runs: `47` / `0` (only valid target executions are consumed)
- selfReportedLimitNotInferred: `YES`
- behavioralMismatchProduced: `NO`
- decision: `HUMAN_REVIEW_REQUIRED` (candidates are not product defaults)

## Limitations

- Comparison and measurement probe only: not the B2 engagement extractor, not the Runner Agent.
- Every target is a synthetic fixture. No real project, credential or private source was used.
- Candidate values and method candidacy are proposals for the Human Gate; nothing is adopted.
- Probe layout: FRESH_VM_PER_TRIAL — one fresh disposable VM per empirical trial (each observer repetition, each fixture, each failure injection and each resource run), verified deleted before the run is a success.
- fanotify is an authoritative candidate only with FAN_REPORT_PIDFD; a PID-only lineage is never authoritative. Where an unprivileged user namespace is unavailable, path-shadow resistance is NOT_MEASURED, not proven.
- The Node.js pin SHA-256 is human-independently verified against nodejs.org; the SHASUMS256.txt PGP signature is NOT_PERFORMED (a product-time supply-chain hardening candidate).
- Only valid target executions are consumed: a completion needs setup complete, target rc 0 and the independently computed result digest; a limit or timeout run needs the controller-observed event after the target started. Failed runs never become candidates, separation or forgery-resistance evidence.
- Target stderr and observer parse failures appear only as closed tokens and digests. RC-10 (strace MALFORMED) and RC-11 (fanotify unrelated_process UNRESOLVED) of the first actual run remain NOT_PROVEN.
