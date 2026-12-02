# B2 Limited OS Process Lifecycle Execution — Authorization Proposal（次のHuman Gate向け、提案のみ）

- 作成: 2026-11-06、Authorization `TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY` の成果物
- 状態: **提案。この文書は何も許可しない。** 初回の実行は HS-01 だけに絞った `b2-limited-os-hs01-execution-proposal.md` に置き換えた（2026-11-06）。 実OSの実行は、次の独立監査と明示的なHuman Decisionの後にだけ、別のcommitで有効にする。
- 前提の設計: `b2-limited-os-harness.md`（Harness）、`b2-async-execution-boundary.md` §18〜§27（Supervisor・Journal）

## 1. 提案するAuthorization
| 項目 | 提案 |
|---|---|
| Human Decision（案） | `B2_LIMITED_OS_PROCESS_LIFECYCLE_EXECUTION_AUTHORIZED`（人間が決める） |
| phase / scope（案） | `task-b-b2-limited-os-process-lifecycle` / `TASK_B_B2_LIMITED_OS_PROCESS_LIFECYCLE_ONLY`（`gate.ts` の `PROPOSED_EXECUTION_SCOPE`） |
| basis | このBatchのcommit（`test: prepare isolated OS lifecycle validation harness and safety gates`）を監査したSHA |
| 新たに許可する項目（案） | `child_process_spawn`・`os_process_binding_execution`・`actual_process_signal_delivery`・`actual_os_process_lifecycle_testing`・`os_lifecycle_harness_execution_enablement`・`real_os_verified_evidence_generation`。**Harnessのentryと、下の固定のcommand・Scenario・CIのjobに限る。** |
| 禁止のまま | 他の全てのdenied（limactl・VM・network・guest・Node.js runtimeのdownload・本番のprivate root / ledger / ownership journal / VM config・製品のcapability・adapterの登録・Trusted Wall Clock・鍵の生成・製品のMeasured Evidence・Smoke・AWS・push・merge） |
| 期限 | 1回のCI run（または人間が決めた回数）。結果の後は再びcode onlyへ戻す |

## 2. Exactly Which Commands
| ID | 絶対path | 引数（固定） | 環境変数 |
|---|---|---|---|
| TRUE | `/usr/bin/true` | `[]` | `{ LC_ALL: 'C' }` だけ |
| SLEEP | `/usr/bin/sleep` | `['1']` または `['30']`（Scenarioごと） | 同上 |

Shellなし。runの開始時と各起動の直前に実行物の同一性（root所有・0755相当・symbolic linkなし・setuidなし・realpath一致・開始時のdev / inodeと一致）を確かめる。検査とexecの間の差し替え（TOCTOU）は残る。実OSの実行の前に、bindingの起動の方式（pathでの起動）の扱いを人間が判断する。他の実行物・引数・環境変数は全て拒否（`allowlist.ts`）。

**人間の判断が要る点（未決）:**
- D1: SIGKILLの配送（ROS-02）を決定的に確かめるには、SIGTERMを無視する固定の実行物が要る。追加しないなら、ROS-02のSIGKILL部分は `NOT_PROVEN` のまま。
- D2: 子の後に残るgroupの成員（ROS-06）を確かめるには、forkする固定の実行物が要る（shellは禁止のまま）。追加しないなら `NOT_PROVEN`。

## 3. Exactly Which Scenarios
主run（全て `expectedRecovery: NONE`）: HS-01〜HS-08（`scenarios.ts`、`b2-limited-os-harness.md` §6.1）。
別run（任意、別のHuman判断）: ROS-13 / ROS-17（Controller crash）。Step A でHarnessのprocessが `/usr/bin/sleep 1` の所有を残したまま終わり、Step B が同じrootのRegistryを読み取りだけで監査し、`RECOVERY_REQUIRED`・`ownership_unresolved`・次のrunの拒否を確かめる。期待が `RECOVERY_REQUIRED` なので主runに混ぜない。processの終了は `sleep` 自身に任せ、signalしない。
対象外: ROS-04（独立のtrack）、ROS-12（電源断）、ROS-14（limactl / VM）。

## 4. Isolation Boundary
- GitHub-hosted `ubuntu-24.04`（labelを固定）の使い捨てのrunner。これだけを隔離の証明としない。
- jobの `permissions: {}`、secretsを参照しない、`persist-credentials: false`、cacheなし。
- Harnessのprocessのcwdを検査済みのrootにする（bindingはcwdを設定しない。`working_directory_not_root` で拒否）。
- 同時に最大2 process、1runの起動要求は最大16。

## 5. Root Directory Policy
- `<realpath(os.tmpdir())>/phantom-rc-private-root-*`、mode 0700、所有者は自分、symbolic linkなし、repositoryと重ならない、`.phantom-private` を含まない（`assessHarnessRoot`）。
- 書き込みはRegistryが作るrunのjournalと、root内のEvidence file（`assessWriteTarget`）だけ。
- 本番のprivate rootは使わない（`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false` のまま）。

## 6. Journal Preconditions
- runの開始の前にRegistryの `audit()` が空。未解決の所有があれば開始しない。
- `journal.durable === true`。START_INTENTのfsyncの後にだけ起動を要求。最新のdurableな記録がこの起動のintentであることを `ObservingPrimitive` が確かめる。
- 終わりにjournalをfileから読み直してreplayし、全てのRESOLVEDを観測で裏付ける。

## 7. Signal Authority
- PGID方式A: 子の終了の観測の前だけ、Supervisorが自分のhandle（token一致）で、自分が起動した子のgroupへ送る。各signalは最大1回。
- 終了の観測の後は送らない（Harnessのguardとbindingの二重）。
- 数値のPID / PGIDへ送るAPIは無い。他人のgroupへsignal 0も送らない（EPERMの確認はしない）。

## 8. Timeout / Resource Limits
| 項目 | 値 |
|---|---|
| Scenarioのtimeout | 最大10 s（HS-02は500 ms、HS-07は200 ms） |
| grace / 回収の上限 | 2 s（HS-07だけ1 ms） |
| 出力 | 最大4096 bytes（本文は保存しない、長さだけ） |
| run全体 | 120 s（Harnessの予算）、jobの `timeout-minutes: 5` |
| 遅れた解決の待ち | 最大10 s |

## 9. Cleanup / Emergency Stop
- Cleanup条件: 全てのrecordがRESOLVED（memoryとjournalのreplay）、全ての解決が観測で裏付けられる、未回収の子が0。
- Emergency Stop（`emergency-stop.ts`）: Test Timeout・Harness Cancellation・Reap Timeout・Group Remains Alive・Signal Authority Lost・Journal Failure・Cleanup Failure・Controller Crash・Unhandled Rejection ほか。掛かると以後の起動を拒否し、実行中のSupervisorにcancellationを要求、残りは `NOT_RUN`。PID / PGIDでの自動のkillはしない。

## 10. Failure Handling
| 結果 | 扱い |
|---|---|
| `REFUSED` | 前提の失敗。何も起動していない。修正して再び監査 |
| `FAILED` | 期待との不一致。processは回収済み。原因を記録し、Scenario / codeの修正は別のreview |
| `RECOVERY_REQUIRED` | `b2-limited-os-harness.md` §5.2 のOperator Recovery手順。成功に書き換えない |
| 非決定的な分岐（HS-07） | 該当のROSを `NOT_PROVEN`（FAILEDではない） |

## 11. Evidence Collection
- `evidence.ts` のschema（format `phantom-os-lifecycle-harness-evidence/v1`）。`environment.kind = REAL_OS`、OS / kernel・Node.jsのversion・commit SHA・command・pid（診断用）・journalのdigest・lifecycle・signal・probe・cleanup・verdict・limitations。
- 正確なcommand、終了code、環境、対象範囲を記録する。生のlog・出力の本文・環境変数の値は保存しない。
- 製品のMeasured Evidenceとは別（`productMeasuredEvidence: false`）。合成のEvidenceと混ぜない（別のfile、別のformatのkind）。
- `REAL_OS_VERIFIED` は、Harnessが実OSで観測し、全ての期待と一致したScenarioだけ。既存CIのPASS（例: ROS-18のext4）を後から読み替えない。

## 12. CI Execution Trigger
- 新しいworkflow（例 `.github/workflows/os-lifecycle-harness.yml`）、`workflow_dispatch` だけ（push / pull_request / scheduleでは動かない）。GitHub Environmentのrequired reviewerで人間の承認を要する。
- 既存の `verify.yml` と `npm test` は変えない（合成だけのまま）。entryは `npm test` のglobに入らないfile。
- 有効にするcommitは、gateのflag・entry・`evidence.ts` のREAL_OS・checkerのscope・`boundary.test.ts` の対応する規則を同時に変え、その差分を独立に監査する。

## 13. Prohibited Operations（実行の承認の後も禁止）
- limactl・VM・guestでの実行・network command・AWS・git操作・shell・user script・任意のcommand。
- 本番のprivate root / ledger / ownership journal / VM config への書き込み、製品のcapabilityの有効化、adapter / primitiveの登録、Trusted Wall Clock、鍵の生成、製品のMeasured Evidence、Smoke。
- 他人のprocess / groupへのsignal（signal 0を含む）、journalや一覧のPIDへのsignal、Recovery Requiredの自動解決。
- git push・PRのmerge（人間が行う）。

## 14. このBatchで有効にしていないもの（確認用）
- `OS_LIFECYCLE_HARNESS_EXECUTION_AUTHORIZED = false`、`runRealOsLifecycleHarness` は常に `REFUSED`。
- 実OSのentry・新しいworkflow・REAL_OSのEvidenceの生成は存在しない。
- `prep-policy.json` は `TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY`。提案のscopeはcheckerが受け付けない。
