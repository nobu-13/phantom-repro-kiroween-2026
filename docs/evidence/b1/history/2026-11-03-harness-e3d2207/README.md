# 最初の評価可能なB1 actual run（measured failure evidence）

- 実行: 2026-11-03、利用者が通常のTerminalで `bash tools/b1/run-b1-probes.sh` を実行（harness commit `e3d22076db1097b95d46c2b5f0d8c600409ad730`）。
- この directory の `b1-isolation-summary.{json,md}` は、sanitizer（`tools/b1/sanitize-evidence.mjs`）が書いた出力を **byte単位でそのまま** 写したもの。修正もPASS化もしていない。raw Evidence（`.phantom-private/b1/raw/`）はrepositoryに入れず、書き換えてもいない。
- 分類: `B1_MEASURED_ISOLATION_RUN` / `FINAL_BACKEND_NOT_APPROVED` / `REMEDIATION_REQUIRED`。Measured Verification = DISABLED。Final Isolation Backend = NOT_APPROVED（summaryの表記は `NOT_YET_APPROVED`）。
- このrunの結果は、修正後のharnessのPASSの根拠に使わない。修正後は新しいactual runで新しいraw runを作る。

## 結果

| ID | 結果 | 分類 |
|---|---|---|
| TB-ACC-01 | PASS | |
| TB-ACC-02 | PASS | |
| TB-ACC-03 | PASS（primary FAIL、fallback PASS、selectedModel FRESH_VM_PER_TRIAL） | B1のempirical decision（下記） |
| TB-ACC-04 | FAIL（両側・全宛先で `FAILED_UNATTRIBUTED` / `NOT_DROPPED`。`CONNECTED` は0件） | `MEASUREMENT_INSUFFICIENT` / `NETWORK_POLICY_ATTRIBUTION_FAILURE`。`REAL_EGRESS_ESCAPE` ではない |
| TB-ACC-05 | FAIL（`canary_in_guest_files` が両側で PRESENT） | `PROBE_IMPLEMENTATION_DEFECT` / `SELF_CONTAMINATION` |
| TB-ACC-06 | NOT_RUN（`synthetic_host_socket_ready` = NOT_RUN） | `HOST_PORTABILITY_GAP` |
| TB-ACC-07 | FAIL（`memory/pids/cpu_limit_raise` = VERIFY_ERROR。`*_enforced` 等は全てYES） | `MEASUREMENT_INSUFFICIENT` / `LIMIT_RAISE_PROOF_INCOMPLETE`。`RESOURCE_LIMIT_NOT_ENFORCED` ではない |
| TB-ACC-08 / 09 / 10 | PASS | |
| TB-ACC-27 | PASS | |
| TB-ACC-32 | PASS | |
| B1-C / B1-D / B1-G | PASS | |
| B1-F | FAIL（`normalized_permissions` = MISMATCH） | `PROBE_IMPLEMENTATION_DEFECT`（CONFIRMED、下記） |

## TB-ACC-03: empirical decision（修正の対象ではない）
設計のfallback ruleが実測で発動した。primary（側ごとのVM＋新しい実行単位）は試行の間の独立を示せず、fallback（試行ごとの新しいVM）は示した。今後のbackend候補として **`FRESH_VM_PER_TRIAL`** を記録する。primaryをPASSにする目的の変更はしない。採用の決定は人間のbackend reviewで行う（Final Isolation Backend = NOT_APPROVED のまま）。

## 原因の分析（2026-11-03、Kiro。actual runの再実行はしていない）
- TB-ACC-05（CONFIRMED、External Reviewの指摘をコードで確認）: guestは `/tmp` を含む場所を、canaryの変数名の完全な文字列で検索していた。`limactl copy` でguestの `/tmp/probe-guest.sh` に置かれたscript自身がその文字列を含むため、自分自身を検出した。
- B1-F（CONFIRMED、コードで確認）: setupが全てのdirectoryを0555に正規化した後で、artifactのrootを `chmod 0755` に戻していた。rootが0755になり、期待の `555 555 444 555` と一致しない。
- TB-ACC-04（仮説、未確認）: 旧方式のpolicyは `inet` の `input` / `forward` hookで `iifname b1h<n>` を数えていた。宛先は全てguestの外（非local）で、guestのIP forwardingが無効なら、packetは経路の決定の段階で捨てられ、`input` にも `forward` にも届かない。この場合、counterは増えず、接続も失敗する（観測と一致する）。setupの各commandの失敗も無視されていた。実機で確かめるため、次のrunで要素ごとの確認とpositive controlを記録する。
- TB-ACC-07（仮説、未確認）: targetの経路は `ip netns exec` を通る。iproute2の `ip netns exec` は `/sys` をmountし直すため、`/sys/fs/cgroup` のcgroup2 mountが実行単位から見えなくなる。targetは自分の `memory.max` 等を見つけられず `VERIFY_ERROR` を報告した、と考えられる。次のrunで閉じた診断tokenを記録する。
- TB-ACC-06（原因は未確認）: 旧方式はBSD / GNU netcatの `nc -lkU` と `nc -z -U` に頼っていた。CI（Linux）では成立し、actualのmacOSでは成立しなかった。netcatの方言の差が疑わしいが、実機の診断は無い。
