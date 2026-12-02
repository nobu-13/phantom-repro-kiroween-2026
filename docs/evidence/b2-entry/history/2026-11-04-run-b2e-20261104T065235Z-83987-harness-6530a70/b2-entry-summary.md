# B2 Entry Closure summary (sanitized)

- evidenceClass: `measured_actual_host_probe`
- runId: `b2e-20261104T065235Z-83987`
- harnessCommit: `6530a70389fd31ec5c42521e6b14a985e95def2c`
- authorizedHarnessCommit: `6530a70389fd31ec5c42521e6b14a985e95def2c` (Human-approved; equal to harnessCommit)
- decisionState: `HUMAN_REVIEW_REQUIRED`
- Measured Verification: `DISABLED`
- B2 Product Implementation: `NOT_AUTHORIZED`
- Required limitation: `outer_host_loopback_block_not_available_on_lima_2_2_1`
- Backend: Lima 2.2.1, APPROVED_CONFIGURATION_CONFIRMED, VM cleanup ALL_DELETED

## EC-01 Node.js runtime pin

- pin: `node-v26.13.0-linux-arm64.tar.gz` sha256 `439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791`
- result: `VERIFIED_IN_GUEST` (HUMAN_REVIEW_REQUIRED)

## EC-02 Engagement tracer comparison

| field | strace | fanotify | inotify |
|---|---|---|---|
| availability | AVAILABLE | AVAILABLE | AVAILABLE |
| authoritative_candidate | YES | YES | NO |
| lineage_attribution | NO | NO | NO |
| lineage_reliability | NOT_APPLICABLE | NOT_APPLICABLE | NOT_APPLICABLE |
| exact_path_attribution | NO | NO | NO |
| artifact_digest_binding | NO | NO | NO |
| target_forgery_resistance | INCONCLUSIVE | YES_WITH_LIMITATION | NO |
| path_shadow_evaluation | ATTACK_PRECONDITION_BLOCKED | ATTACK_PRECONDITION_BLOCKED | ATTACK_PRECONDITION_BLOCKED |
| path_shadow_resistance | NOT_MEASURED | NOT_MEASURED | NOT_MEASURED |
| unrelated_process_separation | INCONCLUSIVE | INCONCLUSIVE | INCONCLUSIVE |
| mock_artifact_separation | INCONCLUSIVE | YES | YES |
| observer_effect | VERIFY_ERROR | VERIFY_ERROR | VERIFY_ERROR |
| required_privilege | ROOT_PTRACE | ROOT_CAP_SYS_ADMIN | ROOT_OR_READ |
| operational_complexity | {"kind":"TRACE_TEXT_PARSING","medianObserverOverheadMs":154} | {"kind":"PYTHON_CTYPES_SYSCALL_LISTENER","medianObserverOverheadMs":2} | {"kind":"PYTHON_CTYPES_SYSCALL_LISTENER","medianObserverOverheadMs":-1} |
| failure_behavior | FAIL_CLOSED_CONFIRMED | FAIL_CLOSED_CONFIRMED | NOT_APPLICABLE |
| result | NOT_CANDIDATE | NOT_CANDIDATE | SUPPLEMENTAL_ONLY |

selectedMethod: `null` (HUMAN_REVIEW_REQUIRED)

## EC-03 Resource policy measurement

| resource | candidateSafeDefault | candidateHardMaximum | candidateUserConfigurableRange | failureMode |
|---|---|---|---|---|
| memory | null MiB (NOT_MEASURED) | null (NOT_MEASURED) | null (NOT_MEASURED) | RESOURCE_LIMIT(memory) -> interrupted |
| pids | null count (NOT_MEASURED) | null (NOT_MEASURED) | null (NOT_MEASURED) | RESOURCE_LIMIT(pids) -> interrupted |
| cpu | 25 percent (CANDIDATE) | 100 (CANDIDATE) | [10, 100] (CANDIDATE) | slower only; ends as TIMEOUT when the wall clock is reached |
| disk | null MiB (NOT_MEASURED) | null (NOT_MEASURED) | null (NOT_MEASURED) | RESOURCE_LIMIT(disk) -> interrupted |
| stdout | null bytes (NOT_MEASURED) | null (NOT_MEASURED) | null (NOT_MEASURED) | RESOURCE_LIMIT(output) -> interrupted; dependent extractors extractor_failed |
| stderr | null bytes (NOT_MEASURED) | null (NOT_MEASURED) | null (NOT_MEASURED) | RESOURCE_LIMIT(output) -> interrupted; dependent extractors extractor_failed |
| wall | null seconds (NOT_MEASURED) | null (NOT_MEASURABLE_IN_ENTRY_CLOSURE) | null (NOT_MEASURED) | TIMEOUT -> interrupted |
| grace | null seconds (NOT_MEASURED) | 5 (CANDIDATE) | null (NOT_MEASURED) | TERM then cgroup kill after the grace period; TIMEOUT -> interrupted |

- selfReportedLimitNotInferred: `YES`
- behavioralMismatchProduced: `false`
- decision: `HUMAN_REVIEW_REQUIRED` (candidates are not product defaults)

## Limitations

- Comparison and measurement probe only: not the B2 engagement extractor, not the Runner Agent.
- Every target is a synthetic fixture. No real project, credential or private source was used.
- Candidate values and method candidacy are proposals for the Human Gate; nothing is adopted.
- Probe layout: FRESH_VM_PER_TRIAL — one fresh disposable VM per empirical trial (each observer repetition, each fixture, each failure injection and each resource run), verified deleted before the run is a success.
- fanotify is an authoritative candidate only with FAN_REPORT_PIDFD; a PID-only lineage is never authoritative. Where an unprivileged user namespace is unavailable, path-shadow resistance is NOT_MEASURED, not proven.
- The Node.js pin SHA-256 is human-independently verified against nodejs.org; the SHASUMS256.txt PGP signature is NOT_PERFORMED (a product-time supply-chain hardening candidate).
