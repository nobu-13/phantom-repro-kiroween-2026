# WP-C6 Final Hardening 実装記録（HD-0032、コードのみ）

- Baseline: `e5becfa32a2919e15a1ba6fd2742d1c3004a132d`（branch `review/stage2b-wp6-4b1`）
- Scope: `REFERENCE_PROBE_C6_FINAL_HARDENING_CODE_ONLY`、executionPermission NOT_GRANTED
- 実行したものはない。VM・Guest・Harness・Lima・Network・Push はすべて NOT_RUN。結果はすべて Fake と VirtualWorld の上の試験で、本番の成功を意味しない。

## 1. 監査指摘 5 件への修正

| # | 指摘 | 修正 | 場所 |
| --- | --- | --- | --- |
| 1 | 本番入口が Registry を開く | origin が PRODUCTION なら、手順 1 の直後に `PRODUCTION_PRECONDITION` で REFUSED。規則は `operation_not_enabled`、`trust_anchor_absent`、`probe_transport_authority_not_enabled`、`production_staging_write_not_authorized`、`production_private_ledger_write_not_authorized`、`run_timer_absent`（今は 6 つとも成立）。Binding・Registry・Staging・Observation に触れない | `reference-probe-orchestrator.ts`、`reference-probe-gate.ts`（`referenceProbeProductionGateRules`、定数だけの純粋関数） |
| 2 | REAL_GATED_PROBE が Backend で拒否される | `checkTransportAuthority` の既存行の手前に probe 専用の分岐（非同期 backend のみ）。判定は `AsyncRealLimaTransport.probeBackendRule` → `referenceProbeBackendTransportRule`（switch、PRODUCTION permit、承認済み adapter、bind 済み transport）。`backendTransportRule`、REAL_GATED、TEST、Smoke provenance は不変。lima-backend に export の追加なし | `lima-backend.ts`、`async-process-transport.ts` |
| 3 | 所有権確認の前に Staging を削除する | `abandon()` と最終の後始末は ownership を先に確認する。未確認なら fence と staging を封印し、staging を削除せず、`closeRun` せず、registry lock を解放しない（`RETAINED_OWNERSHIP_UNCONFIRMED`、`OPERATOR_REQUIRED`） | `reference-probe-orchestrator.ts` |
| 4 | TEST Root がパス名だけで通る | `ReferenceProbeStagingWriter.open(root, permit)`。origin・run id・staging trial id は issued permit から取る。TEST は test root のみ、PRODUCTION は `PRODUCTION_STAGING_WRITE_AUTHORIZED`（false）を必須にし、test root を常に拒否（`test_root_in_production`）。audit は caps の origin を取る。`seal()` を追加 | `reference-probe-staging-writer.ts` |
| 5 | 全体の停止・Timeout 保証がない | 二段階の watchdog と Execution Fence（§2） | `reference-probe-orchestrator.ts`、`async-process-transport.ts` |

## 2. Execution Fence と Watchdog

- **Execution Fence**（`ExecutionFence`、`async-process-transport.ts`）: run ごとに 1 つ。private field の brand で、copy・Proxy・look-alike は fence ではない。一度封印したら再開しない（最初の理由を保持）。
  - `AsyncRealLimaTransport.run()` の受付直前（`#executionPermitted` の直後、transfer の分岐と adapter 呼び出しの前）で確認する。封印済みなら `COMMAND_REJECTED`。fence が付いていて ownership が未確認なら、その場で `process_ownership_unconfirmed` として封印する。fence を付けない既存の経路は動作が変わらない。C2 の予約と所有権の規則は変えていない（fence は追加の拒否だけ）。
  - `ProbeSlotGuardBackend.#blocked` の最初で確認する（create・prepare・target）。封印後の `deleteTrialVm` は新しい削除を始めず `UNCONFIRMED`。
  - orchestrator は fence を transport に ownership journal より先に付け、guard に渡す。
- **Run cancellation**（`ProbeRunCancellation`、orchestrator の module-private class）: cancellation を要求できる唯一の capability。`request(reason)` は冪等で、理由を順に記録する（`soft_deadline`、`hard_deadline`、`caller_cancelled`）。caller の cancellation は `isRequested()` でも promise でも反映する。
- **Soft deadline**: run の登録時点の `caps.timer.now()` に Runner Policy の `runBudgetMs`（`admission.probe.runBudgetMs`）を足した時刻。cancellation を要求し、既存の Controller の停止と cleanup の経路を通る。
- **Hard deadline**: soft に Policy の `finalCleanupAllowanceMs` を足した時刻（予算と猶予は別の値）。計算は安全な整数で検査し、外れたら命令の前に `DEADLINE` で止める。到達時は次の順に処理する。
  1. fence を封印する
  2. staging writer を封印する
  3. cancellation を要求する
  4. Controller がまだ消費していない permit を run の objects で消費する
  5. `TIMED_OUT` を返す
- `TIMED_OUT` は `processState: UNKNOWN`、`ownership: UNCONFIRMED`、`registry: RUN_OPEN_LOCK_HELD`、`staging: RETAINED`、`recovery: OPERATOR_REQUIRED` を示す。プロセスが止まったことは意味しない。`preflight` と `startRun` は hard deadline と race する。元の promise が後で解決・拒否されても結果は無視し（拒否は観測して捨てる）、封印は解除しない。
- TEST の timer は VirtualWorld だけ。本番には timer が無く、事前拒否される。

## 3. 動的テスト（`test/reference-probe-c6-hardening.test.ts`、15 件、Fake と VirtualWorld）

| 要件 | 試験 | 結果 |
| --- | --- | --- |
| Soft deadline による cancellation と正常停止 | create と start に各 450 s。soft（900000 ms）で cancel、`endedVia: cancelled`、削除 1 回、staging REMOVED、run cleaned、timer 2 つとも dispose | PASS |
| Hard deadline で fence が有効になる | startRun が終わらない。`world.now() == 7260000`（= 7200000 + 60000）で TIMED_OUT、permit CONSUMED、lock 保持、staging 保持 | PASS |
| Hard deadline 後に遅れて完了する promise | 解決・拒否のどちらも何も始めない。lock と staging は保持のまま | PASS |
| 遅延完了後の新規命令の拒否 | 遅れて呼んだ本物の TEST Controller 入口は `permit_already_used`。guard の create・prepare・target・delete はすべて `execution_fence_sealed`。primitive への命令は 0 件 | PASS |
| Registry・Ledger・Staging を未解決のまま保持 | `registry_locked`、run が open、staging directory が残る。staging writer は書き込みを拒否する | PASS |
| Operator Recovery による安全な後始末 | lock を operator が解除し、`openRunForRecovery` と `recordRecovery` で cleaned、残骸を除去、同じ nonce は `nonce_replayed` | PASS |
| Timeout と Cancellation の競合 | 同じ時刻に両方。cancellation は 1 回、削除 1 回、run cleaned | PASS |
| Transport の fence（単体） | 封印後の Lima 命令は primitive に届かない。実行中の命令は打ち切らず最後まで監督する。ownership 未確認で封印し、delete も出さない。fence が無ければ従来どおり | PASS |
| Ownership hold | run-trial の start が unknown になると、cleanup-unit も delete も出さない。staging・run・lock を保持し、recovery は未解決の ownership があるため close を拒否する。preflight での unknown でも同じ | PASS |

## 4. Mutation

ソース mutation 41 件（定義と実行器 `/tmp/mut32.py`。毎回 SHA-256 で復元を確認）。すべて検出した。

- 動的試験で検出: 36 件。初回で生き残った 7 件と、静的試験でしか落ちなかった 5 件のうち到達できる 6 件には動的試験を追加した。
- 静的な固定でのみ検出: 5 件。どれも、今の状態では動的に到達できないもの。
  - B5、B6: lima-backend の probe 分岐（flag false で probe transport を作れない）
  - S3: `test_root_in_production`（flag false が先に拒否する）
  - O9: preflight の race（Fake の preflight は終わらない状態にできない）
  - O17: Controller 直前の fence 確認（先に preflight の失敗が拒否する）
- 生存: 0 件。

## 5. 変わっていないもの

- 次のものは変更していない: Golden 値、Human Gate、実行禁止 flag（`REFERENCE_PROBE_OPERATION_ENABLED`、`REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED`、`PRODUCTION_STAGING_WRITE_AUTHORIZED`、`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`、`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED`、`REAL_EXECUTION_ENABLED`）、`backendTransportRule`、Smoke provenance、registry と ledger、`controller.ts`、`controller-core.ts`、`transport-authority*.ts`、`reference-probe-permit.ts`、guest、package entry。
- 未承認の既存試験（`stage2b-authority-closure`、`transfer-supervision`、`boundary`、`async-orchestrator` ほか）は無変更で PASS。

## 6. Kiro の判断（監査で確認してほしい点）

- `gate_permit_or_controller_change` には例外を作っていない（HD-0032 で承認された 5 件のまま）。
  - 理由: 変更したのは Probe の slot guard（backend の wrapper）への fence 確認と、gate の純粋関数 1 つだけ。Controller（`controller-core.ts`、`startProbeRunAsync`）、Gate の判定、Permit の発行と記録は変えていない。
  - ただし、HD-0031 の同項目の例外の path には `reference-probe-orchestrator.ts` と `reference-probe-gate.ts` が含まれていた。この判断が HD-0031 の解釈と違う場合は、人間の判断が必要。

## 7. 残るリスクと WP-D への引き継ぎ

- 本番の timer、trusted clock、承認済み adapter、trust anchor が無い。本番は常に `PRODUCTION_PRECONDITION` で止まる。
- REAL_GATED_PROBE の backend 判定は、純粋な規則と静的な固定だけで確認している（probe transport を作れない）。
- 実行中の Controller が hard deadline をまたぐ場合（命令の途中で期限が来る）は、Fake では作れない（Fake の命令は timeout で必ず終わる）。設計上は、続いて動く Controller の命令は fence と guard で拒否され、削除は UNCONFIRMED になるので cleaned にはならない。ただし Controller が ledger に追加の record を書くことは止めていない。
- JavaScript の promise は取り消せない。hard deadline の後は、元の処理を無視し、命令を拒否することで守っている。process の終了も推測していない。WP-D では、process ごとの kill と回収の確認、process を終了する方針が必要。
- registry の test root の判定は名前のまま（Stage 2B と共有、不変）。本番は (1) で registry に届かないが、flag を有効にする前に WP-D で見直すこと。
