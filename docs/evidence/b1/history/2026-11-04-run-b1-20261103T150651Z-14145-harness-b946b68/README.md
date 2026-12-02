# 2回目の評価可能なB1 actual run（measured evidence）

- runId: `b1-20261103T150651Z-14145`（2026-11-04 00:06〜00:22 JST）。harness commit `b946b6817b8dbbd4fd79e210d8f749f2809dc5c4`。利用者が通常のTerminalで `bash tools/b1/run-b1-probes.sh` を実行した。
- この directory の `b1-isolation-summary.{json,md}` は、sanitizerの出力を **byte単位でそのまま** 写したもの（`cmp` で一致を確認）。修正もPASS化もしていない。raw Evidence（`.phantom-private/b1/raw/`）はrepositoryに入れず、書き換えてもいない。
- runIdの対応は、raw runの完了時刻と、sanitizerがsummaryを書いた時刻の一致で確かめた（rawの中身は読んでいない）。
- 分類: `B1_MEASURED_ISOLATION_RUN` / `PARTIAL_REMEDIATION_CONFIRMED` / `TB_ACC_07_REMEDIATION_REQUIRED` / `FINAL_BACKEND_NOT_APPROVED`。Measured Verification = DISABLED。Final Isolation Backend = NOT_APPROVED（summaryの表記は `NOT_YET_APPROVED`）。
- 1回目のrun（`history/2026-11-03-harness-e3d2207/`）は、raw runの完了時刻からrunId `b1-20261103T142124Z-80461` に対応する（その記録は書き換えていない）。

## 結果

| ID | 結果 | 備考 |
|---|---|---|
| TB-ACC-01 / 02 | PASS | |
| TB-ACC-03 | PASS（primary FAIL、fallback PASS、selectedModel FRESH_VM_PER_TRIAL） | 1回目と同じ。empirical decisionで、修正の対象ではない |
| TB-ACC-04 | PASS | remediation = CONFIRMED（netdev ingress policy、要素ごとの確認、positive control、宛先専用のcounter） |
| TB-ACC-05 | PASS | remediation = CONFIRMED（自己検出の解消） |
| TB-ACC-06 | PASS | remediation = CONFIRMED（NodeのUnix socket helper） |
| TB-ACC-07 | FAIL（`memory/pids/cpu_limit_raise` = VERIFY_ERROR） | 下記 |
| TB-ACC-08 / 09 / 10 / 27 / 32 | PASS | |
| B1-C / B1-D / B1-G | PASS | |
| B1-F | PASS | remediation = CONFIRMED（artifactのroot 0555） |

## TB-ACC-07
- 分類: `RESOURCE_ENFORCEMENT_CONFIRMED` / `TARGET_CGROUP_VIEW_MISMATCH` / `LIMIT_RAISE_PROOF_INCOMPLETE`。`RESOURCE_LIMIT_NOT_ENFORCED = FALSE`。`DENIED` への読み替えはしない。
- enforcementそのもの（両側）: memory_enforced、pids_enforced、cpu_enforced、disk_enforced、stdout_bounded、stderr_bounded、wall_clock_enforced が全てYES。
- 閉じた診断（rawの記録、両側で同じ。External Reviewが値を表示せずに確認）: `*_cgroup_path_resolved` YES、`*_limit_file_visible` NO、`*_write_attempt_result` VERIFY_ERROR、`*_controller_readback_available` YES、`*_controller_value_unchanged` UNCHANGED、`*_limit_raise` VERIFY_ERROR。
- 原因の分析（Kiro、コードの確認。実機では未確認）: setupは `umask 077` の下で `$CG`（`/sys/fs/cgroup/b1`）と `$CG/<unit>` を作るため、両方とも0700でrootの所有になる。targetは、自分のcgroupのpathを特定できても、unprivilegedなので `/sys/fs/cgroup/b1` を辿れず、limit fileが見えない（`NOT_VISIBLE`）。前回の修正（unitの中でcgroup2の通常の階層を張り直す）は、この問題を解かず、さらにtargetにglobalな階層を見せる方向だったため採用しない。次の修正はcgroup namespaceで、targetの見えるcgroupを自分のunitの部分木に限る。
