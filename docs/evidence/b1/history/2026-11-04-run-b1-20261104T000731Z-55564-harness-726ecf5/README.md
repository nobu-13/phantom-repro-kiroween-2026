# 3回目の評価可能なB1 actual run（measured evidence、B1のAcceptanceがPASS）

- runId: `b1-20261104T000731Z-55564`（2026-11-04 09:07〜09:22 JST）。harness commit `726ecf5fbdc8d403de7ebc71ca830adbf42ef8df`。利用者が通常のTerminalで `bash tools/b1/run-b1-probes.sh` を実行した。
- この directory の `b1-isolation-summary.{json,md}` は、sanitizerの出力を **byte単位でそのまま** 写したもの（`cmp` とsha256で一致を確認）。
  - json sha256 `b4fa3b107051b97309e4c92809bbb42f776a467db784daa7bd7cc6fdc9f4117f`
  - md sha256 `a100c7fc54960cf0907aceb8db0bf2f8f18688dd1df2c5b60380f3314eb5f353`
- 書き換え・PASS化のための編集はしていない。raw Evidence（`.phantom-private/b1/raw/`）はrepositoryに入れず、書き換えてもいない。
- runIdは、raw runの中で最も新しい完了のrunとして対応付けた。そのrunの `run.json` と `observations.jsonl` の更新時刻（09:22:17 JST）と、sanitizerがsummaryを書いた時刻（09:22:17 JST）が一致する。rawの観測値は読んでいない。

## 分類
`B1_MEASURED_ISOLATION_RUN` / `B1_ACCEPTANCE_PASS` / `CGROUP_NAMESPACE_ISOLATION_CONFIRMED` / `FRESH_VM_PER_TRIAL_SELECTED_BY_EVIDENCE` / `FINAL_BACKEND_HUMAN_REVIEW_PENDING` / `MEASURED_VERIFICATION_DISABLED`

## 結果
- TB-ACC-01〜10、TB-ACC-27、TB-ACC-32 = PASS。
- B1-C / B1-D / B1-F / B1-G = PASS。
- TB-ACC-03: primaryResult = FAIL、fallbackResult = PASS、selectedModel = `FRESH_VM_PER_TRIAL`。3回の評価可能なrunで同じ結果。設計のfallback ruleによるempirical decisionで、Evidenceが選んだbackend候補は `FRESH_VM_PER_TRIAL`。
- TB-ACC-11〜26・28〜31はB2 / B3の範囲で、NOT_RUN。

## 実測で確かめられた修正（actual runでCONFIRMED）
| 対象 | 1回目の分類（`history/2026-11-03-harness-e3d2207/`） | 修正 | 実測 |
|---|---|---|---|
| TB-ACC-04 | `NETWORK_POLICY_ATTRIBUTION_FAILURE` | `netdev` ingress hookのpolicy、要素ごとの確認、positive control、宛先専用のcounter（`b946b68`） | 2回目・3回目のrunでPASS |
| TB-ACC-05 | `SELF_CONTAMINATION` | canaryの変数名を実行時に組み立てる（`b946b68`） | 2回目・3回目のrunでPASS |
| TB-ACC-06 | `HOST_PORTABILITY_GAP` | NodeのUnix socket helper（`b946b68`） | 2回目・3回目のrunでPASS |
| B1-F | `PROBE_IMPLEMENTATION_DEFECT` | artifactのrootを0555に正規化したまま保つ（`b946b68`） | 2回目・3回目のrunでPASS |
| TB-ACC-07 | `LIMIT_RAISE_PROOF_INCOMPLETE` / `TARGET_CGROUP_VIEW_MISMATCH`（2回目） | cgroup namespaceとnamespace専用のcgroup2のmount（`726ecf5`） | 3回目のrunでPASS |

TB-ACC-07のraw診断（両側で同じ、利用者の報告。値はこのrepositoryで読んでいない）: `cgroup_namespace_supported` YES、`cgroup_namespace_created` YES、`cgroup_namespace_rooted` YES、`cgroup_mount_available` YES、`cgroup_self_limits_visible` YES、`cgroup_parent_visible` NO、`cgroup_sibling_visible` NO、`memory_limit_raise` / `pids_limit_raise` / `cpu_limit_raise` DENIED（`CGROUP_NAMESPACE_ISOLATION_CONFIRMED`）。

## 状態と限界
- Final Isolation Backend: このcommitの時点では **Human Review Pending**（`FINAL_BACKEND_HUMAN_REVIEW_PENDING`。summaryの表記は `NOT_YET_APPROVED`）。B1のAcceptanceのPASSは、backendの承認ではない。
- Measured Verification: DISABLED（`MEASURED_VERIFICATION_DISABLED`）。このsummaryはPHANTOM REPROのmeasured verificationの結果ではない。
- Required limitations（維持）: `outer_host_loopback_block_not_available_on_lima_2_2_1`。隔離の境界は「未信頼の対象 → 実行単位のnetwork namespace → controller所有のdefault deny」で、外側のLima guestはこの境界ではない。
- 資源の値はprobeの値で、製品の既定値ではない。tracingの結果は能力の確認だけで、方式の採用は人間のreviewの後。
- B2へは進んでいない。
