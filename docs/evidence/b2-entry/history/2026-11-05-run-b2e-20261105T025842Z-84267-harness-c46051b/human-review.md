# Human Review: B2 Entry Closure 94-VM Full Actual Host Probe

- Date: 2026-11-05
- runId: `b2e-20261105T025842Z-84267`
- harnessCommit: `c46051b0f80a22567c917fcb124e01527c2d7554`
- authorizedHarnessCommit: `c46051b0f80a22567c917fcb124e01527c2d7554`
- Evidence class: `measured_actual_host_probe`（利用者のTerminalで実行。Kiroは実行していない）
- 保存した写し（byte-identical）:
  - `b2-entry-summary.json` SHA256 `8a35f0796e824192c9cafc09caa2106cfa69ff252ad89f218001d47395fab09d`
  - `b2-entry-summary.md` SHA256 `448696dcd973026b95e6c60b62e365f786ef4ed3242b1a92c8ddf270de0fba93`
- raw Evidence（`.phantom-private/b2-entry/raw/b2e-20261105T025842Z-84267/`）はrepositoryへ入れない。

## 判定（Human Decision）
```text
Full Actual Host Probe = ACCEPTED
Human Gate = SANITIZED_EVIDENCE_ACCEPTED_WITH_LIMITATIONS

94 / 94 VM = ALL_DELETED
EC-01 Node Runtime Pin = CLOSED
EC-02 Engagement Method = ACCEPTED_WITH_LIMITATIONS
EC-03 Resource Policy = ACCEPTED_WITH_NOTES

B2 Product Implementation = NOT_AUTHORIZED
Measured Verification = DISABLED
```
このrunの測定JSONは書き換えない。summaryの `decisionState` は `HUMAN_REVIEW_REQUIRED` のまま。方式の選定（EC-02）と資源の既定値の採用（EC-03）は、次のB2E.11 Human Gateで別に判断する。

## 主要所見
- FRESH_VM_PER_TRIAL: 94 trial VMが完了。VM cleanup = `ALL_DELETED`（94 / 94）。設定 = `APPROVED_CONFIGURATION_CONFIRMED`。`authorizedHarnessCommit == harnessCommit`。
- Required limitation `outer_host_loopback_block_not_available_on_lima_2_2_1` を維持。
- EC-01 = CLOSED（Node.js 26.13.0 を `VERIFIED_IN_GUEST`。SHASUMS256.txt の PGP 署名検証は NOT_PERFORMED のまま＝製品化時のSupply Chain hardening候補）。
- EC-02 = ACCEPTED_WITH_LIMITATIONS。strace・fanotify は `CANDIDATE_WITH_LIMITATION`、inotify は `SUPPLEMENTAL_ONLY`。`selectedMethod = null`（方式は選ばない）。
- Path Shadow Resistance = NOT_MEASURED（unprivileged user namespace の前提が無く、耐性の証明には数えない）。
- EC-03 = ACCEPTED_WITH_NOTES。candidate は提案のみ、全資源 `adopted = false`（Resource Defaults = NOT_ADOPTED）。
  - P2-1: CPU の lower-median の統計的な意味を B2E.11 で確認する。
  - P2-2: Grace KILLED の `targetExecution` の意味を B2E.11 で確認する。

## 未証明・持ち越し
- RC-10（strace MALFORMED）/ RC-11（fanotify unrelated_process UNRESOLVED）= NOT_PROVEN のまま。
- H-A1（positive child の cwd 仮説）= NOT_PROVEN。EC-ACC-51 は予防の修正で、原因の証明ではない。

## 次の段階について
- この記録は方式の選定・資源の既定値の採用・B2 harnessの追加変更・B2 Product Implementation の承認を意味しない。それぞれ別の Human Authorization が必要。EC-02 と EC-03 は B2E.11 Human Gate で判断する。
