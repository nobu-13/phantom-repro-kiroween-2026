# B2 Limited OS Process Lifecycle Harness（準備のみ、code only）

- Human Decision: `B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY_AUTHORIZED`（前回 `B2_DURABLE_OWNERSHIP_CODE_ONLY_ACCEPTED_WITH_CONDITIONS`）
- Authorization: phase `task-b-b2-limited-os-harness-preparation`、scope `TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY`、basis `a9a6f17`（移行のcommit `1736229`）
- 状態: 設計・Test専用Harnessのcode・合成の試験だけ。**実OSのProcessの起動、実Signalの配送、実OSのLifecycle試験は行っていない（NOT_RUN）。**
- 実行の判断: `b2-limited-os-authorization-proposal.md`（次のHuman Gateへの提案。提案だけでは何も許可されない）

## 1. 目的と範囲
次のHuman Gateで、限定的な実OS Process Lifecycle検証（limactl / VMなし）を安全に認可できるよう、検証専用のHarnessを用意する。今回のBatchでは次を満たす。
- 実行用Entry Point（`runRealOsLifecycleHarness`）は常に `REFUSED`。
- Harnessのcodeは実OSのbindingに到達しない（import・呼び出しなし。静的に検査）。
- 既存の `npm test` とGitHub Actionsは、偽のprimitiveと仮想の時計でだけHarnessを動かす。
- 製品のProduction Execution Flagsは全てfalse、`TRUSTED_HUMAN_AUTHORIZATION_KEYS = []`。

## 2. Architecture
置き場所: `packages/runner-controller/test/os-lifecycle-harness/`（Test専用。package entryの `exports` は `./src/index.ts` だけで、`src/` は `test/` をimportできない）。

| module | 役割 |
|---|---|
| `gate.ts` | Execution Safety Gate。`OS_LIFECYCLE_HARNESS_EXECUTION_AUTHORIZED = false as const`。`runRealOsLifecycleHarness()` は常に `REFUSED`（理由 `harness_execution_not_authorized_in_code`・`real_os_binding_not_wired` は無条件）。環境変数・CLI引数・設定ファイルは `ignoredInputs` として記録するだけで、何も許可しない。 |
| `allowlist.ts` | Fixed Command Allowlist、固定の環境変数、要求の検査、実行物の同一性の検査 |
| `isolation.ts` | 専用Temporary Rootの検査、書き込み先の検査、資源の上限 |
| `scenarios.ts` | 固定のScenario（HS-01〜08）とROS Acceptance Matrix |
| `observer.ts` | Lifecycle Observation。`JournalTap`（journalの記録）・`ObservingPrimitive`（起動の前の検査）・`GuardedHandle`（signalの防護） |
| `emergency-stop.ts` | Emergency Stopのlatch、条件ごとの結果、Operator Recovery手順 |
| `evidence.ts` | Evidence Schema、発行（WeakSet）、検証、正規化したJSON |
| `harness.ts` | 合成のrun（前提の検査 → Scenarioの実行 → Cleanup / Recovery Assessment）、Controller Crashの後の評価 |

```
runSyntheticHarness(input: fake primitive, virtual timer, durable test journal)
  ├─ preconditions: root / working directory / durable journal / fixed scenarios / executable identity / limits
  ├─ ProcessOwnershipRegistry(bound 2).attachJournal(JournalTap(DurableOwnershipJournal))
  ├─ for each scenario: superviseProcessAsync(ObservingPrimitive(fake), timer, specForCommand(fixed), cancellation)
  │     ObservingPrimitive.requestStart: stop → budget → allowlist + cwd → durable → START_INTENT一致 → 同時数
  │     GuardedHandle.signalGroup: token一致 かつ exit未観測 のときだけ転送
  ├─ bounded late-resolution wait（遅れたexit / 遅れた起動）
  └─ assessCleanup: in-memory未解決 + journalのreplay（fileから読み直す）+ RESOLVEDの裏付け + 未回収の子
runRealOsLifecycleHarness(policy, env?, argv?, config?) → { decision: 'REFUSED', reasons, ignoredInputs }
```

### 2.1 既存のSupervisorとBindingの再利用の範囲
| 既存 | 再利用 | 理由 |
|---|---|---|
| `superviseProcessAsync`・`ProcessOwnershipRegistry`（`async-process-supervisor.ts`） | そのまま使う（変更なし） | 予約 → START_INTENT → 起動の順序、signalの権限、遅れた起動・未回収の所有の監視は既に実装・合成検証済み。Harnessで別のSupervisorを作らない。 |
| `DurableOwnershipJournal`・`replayOwnershipJournal`（`ownership-journal.ts`） | そのまま使う | Harnessのjournalは試験のprivate rootのrunのjournal（Registryが作成）。 |
| `PrivateRunRegistry`（`run-registry.ts`） | そのまま使う | 試験のroot（`<realpath(os.tmpdir())>/phantom-rc-private-root-*`）だけを開ける。crashの後の再構成・次のrunの拒否。 |
| `os-process-binding.ts`（`createNodeProcessPrimitive`） | **今回は使わない**（import禁止を静的に検査） | 実OSのbindingはこのBatchで呼べない。将来の限定実行では、`ObservingPrimitive` の内側にこのbindingを置く設計（§9、承認案）。bindingのcodeは変更しない。 |
| `os-clock-timer.ts` | 今回は使わない | 同上。将来は `ExecutionTimer` として渡す。 |
| `test/support/async-fakes.ts`（`FakeAsyncPrimitive`・`VirtualWorld`） | 試験で使う | 偽のOSと仮想の時計。true / sleepに似た挙動を試験側で与える。 |

### 2.2 実行が暗黙に始まらないことの保証
- `npm test` のglobは `test/**/*.test.ts`。Harnessの試験は `test/os-lifecycle-harness.test.ts` だけで、偽のprimitive（`primitive: fake`）と仮想の時計（`timer: world`）を渡す。
- `boundary.test.ts` の既存の規則（test配下の全fileで process起動・timer・network・書き込みのtokenを禁止）がHarnessのmoduleにも自動で適用される。
- 追加した静的検査（`boundary.test.ts` の末尾、追加のみ）:
  - Harnessのmoduleは `node:path`・`node:os`・`node:crypto`・`src/index.ts`・`src/vm-config-writer.ts`・`src/ownership-journal.ts` と自分のmoduleだけをimportする。`os-process-binding`・`os-clock-timer`・`createNodeProcessPrimitive`・`process.kill`・`process.env`・`process.argv`・`node:fs`・数値のsignal先を含まない。
  - `OS_LIFECYCLE_HARNESS_EXECUTION_AUTHORIZED` はliteralのfalseで、宣言と1回の読みだけ。`runRealOsLifecycleHarness` の本体は `return evaluateHarnessGate(input);` だけ。決定の型は `'REFUSED'` だけ。
  - `'REAL_OS_VERIFIED'` は `evidence.ts` の語彙と検証の拒否の2か所だけ。
  - `src/` はHarnessを名指さない。Harnessを使う試験は1つだけ。
  - root `package.json` のscriptは既存の4つだけで、Harness・real-OSを名指さない。`.github/workflows/` は `verify.yml` だけで、Harness・`workflow_dispatch`・`schedule` を含まない。

## 3. Execution Isolation（WP3）
GitHub-hosted Runnerが使い捨てであることを、OSの隔離の証明とはしない。Harness自身が次を検査する（`isolation.ts`）。
- 専用Temporary Root: 絶対path、`..` なし、realpathと一致（symbolic linkなし）、親が `realpath(os.tmpdir())`、名前が `PRIVATE_ROOT_TEST_DIR_PREFIX` で始まる、directory、所有者が自分、mode `0700`、repositoryと重ならない、`.phantom-private` を含まない。
- 書き込み: Harnessのcodeは書き込まない（`node:fs` のimportなし）。durableな状態はRegistryが作るrunのjournalだけ。将来のEvidence fileは `assessWriteTarget`（rootの内側だけ）を通す。
- Working Directory: bindingはcwdを設定しないので、子はHarnessのprocessのcwdを継ぐ。Harnessは「cwd = 検査済みのroot」を前提にし、満たさなければ何も起動しない（`working_directory_not_root`）。
- Durable Ownership Journal: `journal.durable === true` でなければ何も起動しない。
- Process Start前のIntent: Supervisorの「予約 → START_INTENT（fsync）→ 起動要求」に加え、`ObservingPrimitive` が「journalの最新のdurableな記録が、この起動と同じcommandのSTART_INTENTで、まだ使われていない」ことを確かめる。確かめられなければ起動しない（`START_WITHOUT_OWNERSHIP`）。
- 同時実行数: Registryの上限2（`HARNESS_LIMITS.maxConcurrentProcesses`）。`ObservingPrimitive` も独立に2を守る。1runの起動要求は最大16。
- Bounded Timeout / Output: Scenarioのtimeoutは最大10 s、出力は最大4096 bytes、run全体の予算120 s、遅れた解決の待ちは最大10 s。
- Network: true / sleepはnetworkを使わない。Hosted Runnerのnetworkを遮断する仕組みはHarnessに無い（限界、承認案に記載）。
- Journalの書き込みの失敗: `JournalTap` が `JOURNAL_FAILURE` でEmergency Stopを掛ける。intentが書けなければSupervisorは起動を要求しない（Fail-closed）。

## 4. Fixed Command Allowlist（WP2）
| ID | 絶対path | Scenarioの固定の引数 |
|---|---|---|
| TRUE | `/usr/bin/true` | `[]` |
| SLEEP | `/usr/bin/sleep` | `['1']`・`['30']`（Scenarioごとに1つ） |

- 環境変数は `{ LC_ALL: 'C' }` だけ（Harnessのprocessから何も継がない）。
- Shellなし（`shell: false` のliteral、bindingはargvを直接渡す）。
- 拒否（`checkCommandRequest`）: 任意の実行物・引数、shellの要求、shellのmetacharacter、path traversal、相対path、承認されていないworking directory、承認されていない環境変数（`LD_*`・`DYLD_*`・`NODE_*`・`PATH`・`BASH_ENV` などは `environment_injection`）、network command、limactl・AWS CLI・git・shell・interpreter・kill系、user script。
- 利用者の指定したcommandをそのまま実行する機能は無い。specは `specForCommand(固定のcommand)` だけで作る。
- 実行物の同一性（`assessExecutableIdentity`、起動の前）: symbolic linkでない、realpathが同じ、regular file、root所有、group / othersが書けない、実行可能、setuid / setgidなし。残る競合（NOT_PROVEN）: bindingはpathで起動するので、検査と起動の間の差し替えは除けない（root所有の `/usr/bin` の差し替えにはrootの権限が要る）。

## 5. Journal / Signal / Reap / Recovery Safety（WP4）
現行のPGID方式A（終了の観測の前だけgroupへsignal）を暫定で使う。
| 不変条件 | 実装 |
|---|---|
| 1. 所有を確認できないgroupへsignalしない | signalは `GuardedHandle` 経由、handleのtokenが一致するときだけ。数値のPID / PGIDを受け取るAPIは無い（静的検査）。 |
| 2. 子の終了の観測の後はgroupへsignalしない | `GuardedHandle` はexitの観測の後の要求を `REFUSED_AFTER_EXIT` とし、bindingへ転送しない。Supervisor・bindingの既存の `AUTHORITY_LOST` と二重。 |
| 3. Signalの成功を回収の成功とみなさない | 解決にはexitの観測・exitの後のGONE・RELEASEDの全てが要る。 |
| 4. Groupの消滅を確認できなければRecovery Required | `PRESENT_OR_REUSED` / `UNKNOWN` → `GROUP_REMAINS_ALIVE` のEmergency Stop、runは `RECOVERY_REQUIRED`。 |
| 5. PID / PGIDの再利用を無視しない | exitの後の存在の確認は信用しない（ESRCHだけ）。journalのpidは診断用（`processIdentity.diagnosticOnly: true`）。 |
| 6. journalのRESOLVEDを自己申告だけで信用しない | `assessCleanup` がjournalをfileから読み直してreplayし、各RESOLVEDを観測（exit・GONE・RELEASED、またはNO_CHILD）で裏付ける。裏付けが無ければ `journal_resolution_not_corroborated`。別sessionの記録は採用しない。 |
| 7. 未回収のprocessがあれば成功を報告しない | `harnessSuccess` は `runVerdict = SYNTHETICALLY_VERIFIED` のときだけtrue。未解決・未回収・裏付けなし・Emergency Stopのどれかで不可。 |

### 5.1 Emergency Stop
latch（resetなし）。掛かると、以後の起動を全て拒否し、実行中のSupervisorにcancellationを要求する（Supervisorが自分のhandleで、権限がある間だけ終了させる）。残りのScenarioは `NOT_RUN`。Emergency Stop自身はsignalを送らず、processを名指す手段を持たない。

| 条件 | 発生 | runの結果 |
|---|---|---|
| TEST_TIMEOUT | runの予算の超過 | RECOVERY_REQUIRED |
| HARNESS_CANCELLATION | 外部のcancellation | FAILED |
| REAP_TIMEOUT | 遅れた解決の待ちの後も回収が未確認 | RECOVERY_REQUIRED |
| GROUP_REMAINS_ALIVE | exitの後にgroupがGONEでない | RECOVERY_REQUIRED |
| SIGNAL_AUTHORITY_LOST | 転送したsignalが `FAILED` / `AUTHORITY_LOST` | RECOVERY_REQUIRED |
| JOURNAL_FAILURE | journalのappendの失敗 | RECOVERY_REQUIRED |
| CLEANUP_FAILURE | releaseの失敗 | RECOVERY_REQUIRED |
| CONTROLLER_CRASH | 次のControllerでの評価（`assessAfterControllerCrash`） | RECOVERY_REQUIRED |
| UNHANDLED_REJECTION | 未処理のrejectionの観測 | RECOVERY_REQUIRED |
| COMMAND_NOT_ALLOWLISTED / START_WITHOUT_OWNERSHIP / CONCURRENCY_EXCEEDED / UNEXPECTED_LIFECYCLE | 起動の前の検査の失敗・想定外の状態 | FAILED |
| OWNERSHIP_WATCH_FAILED / JOURNAL_RESOLUTION_NOT_CORROBORATED | 監視の失敗・裏付けのない解決 | RECOVERY_REQUIRED |

### 5.2 Operator Recovery手順（`OPERATOR_RECOVERY_PROCEDURE`、自動化しない）
1. 停止: このrunner / rootで次のHarnessのrunを始めない。rootとjournalを変えない。
2. 読み取りだけ: rootのRegistryを開き、`unresolvedOwnership(runId)` と `audit()` を記録（command・events・session）。
3. journalのPIDは診断用。journalや一覧から取ったPID / PGIDへsignalしない。
4. 人間が特定: command line・開始時刻・親を、固定のAllowlistとrunの開始時刻と照合（`ps -o pid,pgid,lstart,args`）。`/usr/bin/sleep` は固定の引数の後に自分で終わる。
5. 使い捨てのrunner: jobを終える（Hosted RunnerのVMは破棄される）。それ以外のhostでは、各processを人間が判断する。
6. journalの記録の解決には検証可能な証拠とHuman Gateが要る（この範囲に解決のAPIは無い）。
7. 見つけたものは `NOT_PROVEN` / `RECOVERY_REQUIRED` として記録し、成功に書き換えない。

## 6. ROS Acceptance Matrix（WP5）
| ID | 扱い | Scenario | 実OSで残る差 | 合成（今回） | 実OS |
|---|---|---|---|---|---|
| ROS-01 | Harness | HS-01 | — | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-02 | Harness | HS-02・HS-03・HS-07 | SIGKILLの配送はTERMを無視する固定の実行物が要る（Allowlistに無い）。HS-07は非決定的に送りうる | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-03 | Harness | HS-02・HS-04 | bindingの `AUTHORITY_LOST` の競合はROS-04の論証に依る | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-04 | 独立のtrack | — | `exitCode` / `signalCode` と `'exit'` の順序（Node.js / libuv）。観測では全ての場合を証明できない | — | NOT_PROVEN |
| ROS-05 | Harness | HS-01・HS-05 | EPERMは他人のgroupが要る（禁止） | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-06 | Allowlistでは証明できない | — | 子の後に残る成員にはforkする固定の実行物が要る（shellは禁止）。合成のみ | SYNTHETICALLY_VERIFIED（偽のprimitive） | NOT_PROVEN |
| ROS-07 | Harness | HS-07 | 遅れたSTARTはtrue / sleepで決定的に作れない（合成のみ） | SYNTHETICALLY_VERIFIED | NOT_RUN（start部分はNOT_PROVEN） |
| ROS-08 | Harness | HS-01 | 重複・起動後の `'error'`・pipeの失敗はtrue / sleepで作れない | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-09 | Harness | HS-07 | 1 msの回収の上限を外したときだけ観測（非決定的） | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-10 | Harness | HS-02・HS-08 | — | SYNTHETICALLY_VERIFIED（仮想の時計） | NOT_RUN |
| ROS-11 | 既存の試験（Test Directory部分） | `vm-config-writer.test.ts` | 本番directoryはNOT_AUTHORIZED | SYNTHETICALLY_VERIFIED（実fs、一時dir） | Test Directory部分は承認案で扱う |
| ROS-12 | 対象外 | — | 電源断のfsync耐久性 | — | NOT_PROVEN |
| ROS-13 | 別のrun | — | 生きた子を残したControllerの終了と、別のstepでの監査。期待はRECOVERY_REQUIREDなので主runに入れない | SYNTHETICALLY_VERIFIED（書き込みの停止で模擬） | NOT_RUN |
| ROS-14 | 対象外 | — | limactl / VM | — | NOT_RUN（BLOCKED） |
| ROS-15 | Harness | HS-01（全Scenarioのjournal） | 電源断の耐久性はROS-12 | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-16 | Harness | HS-01・HS-06 | — | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-17 | 別のrun | ROS-13と同じ | — | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-18 | 既存の試験 | `vm-config-writer.test.ts` | ext4の結果は既存CIのPASSだが、REAL_OS_VERIFIEDへ読み替えない | macOSでSTABLE、他はseam | NOT_PROVEN |
| ROS-19 | Harness | HS-06 | — | SYNTHETICALLY_VERIFIED | NOT_RUN |

### 6.1 Scenario（全て `expectedRecovery: NONE`、主runの候補）
各Scenarioは Objective・Preconditions・Fixed Command・Expected Lifecycle（Supervisorのtraceの完全一致）・Expected Signal Behavior（配送されたsignalの順序、exitの後は0）・Expected Ownership Journal Events（recordごとの完全一致）・Expected Recovery State・Evidence・Timeout・Cleanup Rule・Failure Classificationを `scenarios.ts` に持つ。

| ID | Command | Driver | 期待のsignal | 期待のjournal |
|---|---|---|---|---|
| HS-01-start-exit | `/usr/bin/true` | 自然終了 | なし | INTENT・CONFIRMED・REAP・GONE・RELEASED・RESOLVED |
| HS-02-timeout-sigterm | `/usr/bin/sleep 30`（timeout 500 ms） | timeout → 終了 | SIGTERM | INTENT・CONFIRMED・TERMINATION・REAP・GONE・RELEASED・RESOLVED |
| HS-03-harness-cancellation | `/usr/bin/sleep 30`（200 msでcancel） | cancel → 終了 | SIGTERM | HS-02と同じ |
| HS-04-signal-after-exit | `/usr/bin/true` | exitの後のsignalの要求 | なし（`REFUSED_AFTER_EXIT`、転送なし） | HS-01と同じ |
| HS-05-probe-while-running | `/usr/bin/sleep 1` | 起動の直後にsignal 0 | なし | HS-01と同じ |
| HS-06-concurrent-bound | `/usr/bin/sleep 1` ×3（上限2） | 同時の起動 | なし | 2 recordがHS-01と同じ。3つ目はintentも起動もなし |
| HS-07-unreaped-late-exit | `/usr/bin/sleep 30`（timeout 200 ms・grace 1 ms・reap 1 ms） | 回収の未確認 → 遅れたexit | SIGTERM・SIGKILL | INTENT・CONFIRMED・TERMINATION・UNCONFIRMED・REAP・GONE・RELEASED・RESOLVED |
| HS-08-monotonic-timer | `/usr/bin/sleep 1` | 自然終了、経過時間 [900, 5000] ms | なし | HS-01と同じ |

Failure Classification: trace / journal / signalの不一致・exitの後の配送・経過時間の範囲外は `FAILED`。groupがGONEでない・回収の未確認・releaseの失敗・所有の未解決・journalの失敗・裏付けのない解決は `RECOVERY_REQUIRED`。HS-07で回収が上限内に済んだ場合はROS-09を `NOT_PROVEN`（FAILEDではない）。

## 7. Evidence Schema（WP6）
format `phantom-os-lifecycle-harness-evidence/v1`。製品のMeasured Evidenceとは別: `evidenceClass` は `HARNESS_LIFECYCLE` / `HARNESS_LIFECYCLE_RUN`、`productMeasuredEvidence: false`（literal）、`src/measured-evidence.ts` に触れない。

| field | 内容 |
|---|---|
| scenarioId・ros | Scenario IDと対応するROS |
| environment | kind（今回は常に `SYNTHETIC_FAKE_PRIMITIVE_VIRTUAL_CLOCK`）・platform・OSのrelease・Node.jsのversion・journalの種類 |
| repositoryCommitSha | 40桁のhexでなければ `UNKNOWN`（作った値を入れない） |
| command | 実行物のID・絶対path・固定の引数（環境変数の値は入れない） |
| processIdentity | `diagnosticOnly: true`・pid（診断用） |
| journal | 記録のSHA-256（正規化したJSON）・件数・recordごとのevents |
| traces・lifecycle | Supervisorのtrace、start / exit / releaseの時刻（仮想時間）と結果 |
| signalAttempts | signal・結果・転送したか・exitの後か |
| groupProbes | 結果・exitの後か |
| cleanup・recoveryRequired | handleの状態、未解決・未回収・裏付けなし |
| verdict・failures・limitations | 観測から導いた状態と理由、限界（実OSで残る差を含む） |
| outputBytes・elapsedMs | 出力の長さだけ（本文は保存しない）、経過時間 |

状態: `SYNTHETICALLY_VERIFIED`・`REAL_OS_VERIFIED`・`NOT_RUN`・`NOT_PROVEN`・`REFUSED`・`FAILED`。
- verdictは観測と期待の比較から導き、呼び出し側は宣言できない。発行はWeakSetで、手で作ったobject・JSONの往復は `evidence_not_issued`。発行したobjectはdeep freeze。
- environmentが `REAL_OS` の要求は `REFUSED`（`real_os_evidence_not_authorized`）。**このBatchで `REAL_OS_VERIFIED` は生成しない**（語彙にだけ存在）。
- 合成のEvidenceには「実OSの状態はNOT_RUN」を限界として必ず入れる。
- runの要約: `runVerdict` は `REFUSED`（前提の失敗）> `RECOVERY_REQUIRED` > `FAILED` > `SYNTHETICALLY_VERIFIED`。`harnessSuccess` は最後のときだけtrue。

## 8. Synthetic Tests と Mutation（WP7・WP8）
`test/os-lifecycle-harness.test.ts`（29件）と `boundary.test.ts` の追加3件。偽のprimitive・仮想の時計・OSの一時directory（Registryのjournalだけ）。
- 受入: 全Scenarioを1runで実行し `SYNTHETICALLY_VERIFIED`、journalのreplayが全て解決、Registryがrunを `cleaned` で閉じる、timerの漏れ0、未処理のrejection 0。
- 否定: Unauthorized Execution（偽のpolicy・環境変数・argv・設定でもREFUSED）、Allowlist Bypass（21通り、primitiveの直前でも）、Environment Injection、実行物の同一性、Root / 書き込み先、Missing Durable Journal、Intent Write Failure、Start Without Ownership（intentなし・別のcommand・再利用・volatile）、Concurrent Overflow（Registryと観測側）、Signal Authority Loss、別tokenのsignal、PGID Reuse、Reap Timeout、Late Start、Group Remains Alive、Unhandled Rejection・Cancellation・Test Timeout、Incomplete / Corrupt / 読めないJournal、Cleanup Failure、裏付けのないRESOLVED・別session、Controller Crash（ROS-13 / 17の模擬）、Forged Success Evidence、Unauthorized Production Capability、観測からのverdict。
- Mutation: Harnessの38か所に安全の欠陥を入れ（guard・intent・allowlist・同一性・root・gate・evidence・emergency stop・待ち）、最初の実行で34件を検出。残り4件のうち3件（M02 別tokenのsignal、M32 exitの後の配送、M33 GONEの欠如）は試験を追加して検出。M13（`GROUP_REMAINS_ALIVE` を掛ける2つの経路の片方の除去）は、もう片方の経路が同じ条件を掛けるため観測上同値で生存（追加で試したもう片方だけの除去 M13b も同じ）。両方の除去（M13c）は検出。最終: 38件中37件を検出、1件は同値の変異。毎回、元のfileをSHA-256で照合して復元した。

## 9. 将来の限定実行の形（設計のみ、未実装）
- 別のentry（`npm test` のglobに入らないfile、例 `test/os-lifecycle-harness/real-entry.ts`）が、gateの許可の後にだけ `createNodeProcessPrimitive()` と `createExecutionTimer()` を作り、`ObservingPrimitive` で包んで `runSyntheticHarness` と同じ流れを通す。そのとき `environment.kind = REAL_OS` のEvidenceを `REAL_OS_VERIFIED` にできるのは、次のHuman Decisionが `evidence.ts` の変更を承認した後。
- その変更（gateのflag・entry・evidenceのREAL_OS・CIのtrigger・checkerのscope）は全て次の独立監査の対象。今回は何も入れていない。

## 10. 限界
- 全て合成。実OSでの起動・signal・回収・groupの消滅・timerの実時間は `NOT_RUN`。
- 有限の試験と変異で、全ての欠陥を見つけたとは主張しない。
- Hosted Runnerのnetworkは遮断していない（true / sleepはnetworkを使わない）。
- 実行物の検査と起動の間の差し替え、cwdをbindingが設定しないことは残る（承認案に条件として記載）。
- `GuardedHandle` はexitの観測をpromiseの次の段で知る。exitと同じ段のsignalの競合はbindingの `AUTHORITY_LOST`（ROS-04の論証）に依る。

## 11. Final Audit Fix（Human Decision `CHANGES_REQUIRED`、reviewed `057ae9e`、Authorization は `TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY` のまま）
- Fix 1 NO_CHILD の裏付け: `assessCleanup` は全ての RESOLVED に、その record id に結び付いた start の観測がちょうど1件あり、command が一致することを要求する。NO_CHILD_CONFIRMED はその観測が `NO_CHILD` か `REFUSED_BY_HARNESS` のときだけ。観測0件（journal だけの自己申告）は `journal_resolution_not_corroborated`。そのため `ObservingPrimitive` は、Harness が拒否した起動にも、その起動の START_INTENT の record id を結び付ける（各 intent は1回だけ）。
- Fix 2 Synthetic Primitive の境界: `provenance.ts` が実行時に、試験の偽物 `FakeAsyncPrimitive` だけを受け付ける（private brand、prototype の完全一致、instance の `requestStart` の上書きなし、凍結した prototype と読み込み時の `requestStart`）。plain object・`Object.create`・Proxy・subclass・上書きを拒否する。確認は `runSyntheticHarness` の前提（`ObservingPrimitive` を作る前）、`ObservingPrimitive` の constructor、唯一の転送の直前の3か所。型宣言は信用しない。`FakeAsyncPrimitive.prototype` は凍結した。
- Fix 3 Promise rejection: Harness Cancellation・Run Budget・Scenario Cancellation（timer と外部の cancellation）・遅れた解決の待ち・rejection の監視の登録 / 解除を全て捕捉する。Supervisor に渡す `requested` は reject しない（失敗は cancellation の要求に変え、Supervisor が権限のある間に自分の子を終わらせる）。失敗は `ASYNC_MONITOR_FAILED`、Scenario の中の失敗は `HARNESS_INTERNAL_FAILURE`（どちらも RECOVERY_REQUIRED）。予算の timer と rejection の監視を用意できなければ何も起動しない（REFUSED）。
- Fix 4 Executable Identity: run の開始時に加え、各起動の直前（allowlist の後、journal の検査と転送の前）に同一性を確かめ、開始時の dev / inode と一致しなければ拒否する（`EXECUTABLE_IDENTITY_CHANGED`）。合成では偽の probe だけで確かめた。**TOCTOU は解決していない**: binding は path で起動するので、直前の検査と exec の間の差し替えは残る（窓を狭めただけ）。
- 付随の修正: Evidence の直列化は正規化できないとき例外にする（以前は `undefined` を返しえた）。Evidence の lifecycle に拒否の理由（`refusal`）を加えた。
- 試験: Harness の試験 29件 → 37件、`boundary.test.ts` の Harness の静的検査 3件 → 4件（追加だけ）。変異: 修正に対する 25件（＋複合1件）を入れ、24件と複合を検出。F1e（1つの record に複数の観測）は、各 intent を1回だけ結び付ける実装のため観測上同値。

## 12. Limited OS Execution Preparation（Human Decision `B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY`、basis `5e89b5c`）
- Rejection Monitor（WP1）: rejection source を渡したなら、`subscribe` は解除関数を返さなければならない。`undefined`・`null`・関数でない値は `rejection_monitor_unsubscribe_invalid`、throw や subscribe の無い source は `rejection_monitor_unavailable`。どちらも REFUSED で起動要求は0件。解除の失敗は `ASYNC_MONITOR_FAILED`（RECOVERY_REQUIRED）。将来の実 OS の entry では monitor を必須にする（`real-entry.ts`）。
- Real OS Entry（WP2）: `prepareRealOsHs01Execution(request, monitors, livePolicy)` はデータだけを受け取り、常に REFUSED。primitive・timer・operations を受け取らない。合成の entry（`runSyntheticHarness`）と provenance は変えていない。将来の組み合わせは `real-entry.ts` の冒頭（registry → durable journal → 起動の直前の同一性 → binding を包む実 OS 用の observer → supervisor(1) → cleanup → eligibility）。
- CI（WP3）: `.github/workflows/os-lifecycle-harness.yml`（inert、`if: false`、拒否の step だけ）。`boundary.test.ts` が trigger・権限・job・step を固定し、`verify.yml` の SHA-256 を固定する。
- Evidence（WP4）: `real-os-evidence.ts` に REAL_OS_VERIFIED の13の条件を実装し、発行は常に REFUSED。
- HS-01 の計画（WP5）と次の Gate の提案（WP7）: `b2-limited-os-hs01-execution-proposal.md`。
- 試験: Harness の試験 37件 → 44件、`boundary.test.ts` の Harness / workflow の静的検査 4件 → 6件（workflow の一覧の規則だけを変更、他は追加）。`npm test` 735件 → 744件。変異 32件、全て検出。

## 13. HS-01 Real OS Safety Closure（Human Decision `B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY`、basis `4bea0f4`）
- src の変更は `os-process-binding.ts` だけ（狭い変更、src からも package の entry からも到達しない）。詳細は `b2-limited-os-hs01-execution-proposal.md` §12。
- 3種類の入力を分ける: 自己申告の candidate のデータ、binding が発行した観測（trace）、journal に裏付けられた lifecycle（replay）。合成の primitive の provenance（`provenance.ts`）は変えていない。
- 新規: `event-chain.ts`。変更: `real-os-evidence.ts`（真正性の評価、発行は常に REFUSED）、`real-entry.ts`（計画と open items の更新）。
- 試験: `os-process-binding.test.ts` に11件（fake の OS operations）、`boundary.test.ts` に1件。`npm test` 744件 → 756件。変異 29件中28件を検出、1件（journal との対応の欠如の検査）は journal の lifecycle の検査と binding の検査で同じ条件が拒否されるため観測上同値。
- `boundary.test.ts` の変更（報告）: binding の I/O の許可に `node:fs` を追加（lstat / realpath の各1回だけ、書き込みの API が無いことを追加の検査で固定）、起動の呼び出しの正規表現に cwd の spread を追加、Harness の file 一覧に `event-chain.ts` を追加、`event-chain.ts` だけが binding の読み取り用の accessor を import できる、binding の契約試験が chain を動かせる、発行の形をより厳しく固定。既存の `os-lifecycle-harness.test.ts` の2つの Assertion を更新（発行の理由に `binding_observation_not_verified` を追加＝厳しくする方向、open items の状態を code で閉じた2件と新しい2件に更新）。

## 14. HS-01 Evidence Integrity Final Audit Fix（Human Decision `CHANGES_REQUIRED`、reviewed `f442fc5`、Authorization は `TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY` のまま）
- Fix 1 Event の内容: candidate の event と binding 由来の event を、識別・順序・source・detail の全てを含む正規化 JSON で比較する（変更・欠損・追加を検出）。exit は binding の EXIT_OBSERVED が決める: `{ code: 0 }` 以外（code ≠ 0、signal による終了）は `observed_exit_not_clean`、candidate の exit が観測と違えば `exit_observation_mismatch`。
- Fix 2 Start の識別: HS-01 の起動は、呼び出し側の intent source が報告する durable な START_INTENT（session・record・command）に結び付く。valid で未使用の intent が無ければ起動しない（`no_durable_intent` / `intent_already_used`、process 全体で1回）。binding は START_INTENT_BOUND を記録し、START_CONFIRMED に intent と pid を入れ、HS-01 の handle は pid を公開する（supervisor は変更なし: 既存の `pidOf` が journal の START_CONFIRMED に pid を書く）。event chain は record を binding からだけ取り、journal の START_INTENT（session・record・command）と START_CONFIRMED の pid を照合する。異なる実行の trace と journal の混合は RECOVERY_REQUIRED。これは独立した記録の間の整合で、認証ではない（整合する journal を作れば通ることを陽性の対照の試験で明示）。
- Fix 3 A04: (a) groupConfigured、(b) groupObservedLive、(c) groupGoneAfterExit を独立に評価する（`OBSERVED_CONSISTENT` / `NOT_PROVEN` / `MISSING` / `CONTRADICTED`）。データの契約は (a)(c) を必須にし、(b) は観測か、NOT_PROVEN の明示（`newProcessGroup: false` と制約 `A04_GROUP_FORMATION_NOT_PROVEN`）を求める。NOT_PROVEN の (b) は他の観測を失敗にしないが、形成を確認したとは報告しない。
- 変更（報告）: `createHs01ProcessPrimitive` に3つ目の必須の引数（intent source）、`boundary.test.ts` の署名の規則を更新、既存の試験の1件（引数の数 2 → 3）、データの契約の A04(b) の規則（NOT_PROVEN の明示を認める。明示の無い false は従来どおり失敗）。

## 15. HS-01 Real OS Wiring Preparation（Authorization `TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY` のまま、policy の移行なし）
- 詳細と最終 Proposal は `b2-limited-os-hs01-execution-proposal.md` §13。WP1（journal 由来の Trusted Intent Capability）・WP3（実行の条件のデータ検査）・WP4（CI 不変）を実施。WP2（REAL_OPERATIONS への接続）は denied `real_os_binding_wiring` に当たるため BLOCKED。
- 変更（報告）: `boundary.test.ts` の binding の import の規則（`./ownership-journal.ts` を追加、読み取りの関数だけを使うことを追加の検査で固定）、HS-01 の factory の署名の規則（intent source は関数か発行済みの capability）、event chain の claims に `intentSource` を追加した既存の期待値の更新。試験 `npm test` 762件 → 766件。変異 22件中、最初の実行で18件を検出、試験の追加で1件（W3a）を検出、3件（W1b・W1g・W1h）は同じ条件を別の検査が拒否するため観測上同値。

## 16. HS-01 Real OS Wiring Gate A（Human Decision `B2_HS01_REAL_OS_WIRING_SOURCE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_HS01_REAL_OS_WIRING_SOURCE_ONLY`、basis `5296bc6`）
- 詳細は `b2-limited-os-hs01-execution-proposal.md` §14。WP0（policy の移行、`f02a89c`）・WP1（journal 自身の file の識別）・WP2（closed / broken の journal）・WP3（source only の接続、常に REFUSED、primitive を返さない）・WP4（CI 不変）。
- 変更（報告）: `issueHs01IntentCapability` の署名（`run, uid` → `journal`）と、それに合わせた既存の試験の更新。`boundary.test.ts` の capability の規則（`.readBack()` を要求し、path・directory・`OWNERSHIP_JOURNAL_FILE_NAME` を禁止）。`REAL_OPERATIONS` の参照数の規則（4 → 5。5件目は `REAL_OPERATIONS.inspectDirectory(p)` だけで、`.startChild` / `.signalGroup` は禁止）。fault の step に `readback_read` を追加。既存の assertion は緩めていない。
- 生き残った変異（観測上同値）と、それを拒否する独立の検査:
  - W1b（`instanceof` の削除）: private field の getter（`broken` / `open`）の access が `Object.create`・Proxy・plain object で throw し、拒否する。
  - W1g（`events.length === 1` の削除）: 「最後の durable な行が START_INTENT」の検査が、その record に後の event が無いことを含む。
  - W1h（`last.event` の検査の削除）: `last.command === '/usr/bin/true'` が START_INTENT を要求する（`command` を持つのは START_INTENT の行だけ）。W1g+W1h+command の組み合わせの変異は検出した。
- WP1/WP2 の単独で生き残った変異（G2〜G9・J1・J3・J5〜J7）は多層の1層だけを外したもので、組み合わせ（closed / broken の全検査、file の識別、状態の比較、session の結び付き）は全て検出した。
- 試験 `npm test` 766件 → 772件（Commit 1、durable-ownership に WP1/WP2 の6件）→ 775件（Commit 2、durable-ownership に WP3 の2件、boundary に1件）。durable-ownership は WRITING_TESTS なので file の置き換えを使える。

## 17. HS-01 Execution Entry（Human Decision `B2_HS01_EXECUTION_ENTRY_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY`、basis `74d1636`）
- 詳細は `b2-limited-os-hs01-execution-proposal.md` §15。新しい harness の module は `execution-context.ts`（WP3、I/O なし）と `hs01-entry.ts`（WP2 / WP4）。`event-chain.ts` に読み取りだけの `hs01TraceStateOf` / `hs01StartRequestsOf` を追加した（import は不変）。src は変更していない。
- 変更（報告）: `boundary.test.ts` の harness の file の一覧に2件を追加した（既存の全ての規則がそのまま適用される）。新しい静的な試験を1件追加した。prep の自己試験は 95件 → 98件。
- 訂正: Gate A の文書（提案 §14.1、tasks 3.0a-28）の denied の件数「53件」は誤りで、正しくは52件。
- 試験: `npm test` 775件 → 781件（E2E 1件、REAL の拒否 1件、不一致 1件、evidence の記録 1件、context 1件、boundary 1件）。
- 変異 30件、全て検出した。内訳は entry 11件、evidence 6件、context 13件。E8（policy の findings を起動の前の判断から外す変異）は、最初の実行では host の probe の後に拒否されるため生き残った。「context と policy の findings は probe 0件で拒否する」という assertion を追加して検出した。

## 18. HS-01 Remote CI Failure & Preflight Closure（`CHANGES_REQUIRED` on `cc2839c`）
- 詳細は提案 §16。変更は試験の fixture の uid（実行 process の uid）、`execution-context.ts` の Human Review の条件（厳しくするだけ）、負の試験の追加。src・workflow・policy は変更していない。CWD の起動前の一致は BLOCKED（binding の変更が要る）。
- 変更（報告）: synthetic の fixture `eSources()` に `prevent_self_review: true` と `approvalsForRunId` を追加し、期待値 `preventSelfReview` を true に変えた（条件を厳しくしたことに伴う変更）。
- 変異: 新しい8件（H1〜H7、R1）を全て検出した。

## 19. HS-01 CWD & Primitive Identity Preflight（Human Decision `B2_HS01_CWD_PREFLIGHT_CODE_ONLY_AUTHORIZED`、basis `9be4aaf`）
- 詳細は提案 §17。
- 変更（報告）:
  - `boundary.test.ts`: event-chain.ts の binding の import に、読み取りだけの `bindingTracePairsWith` を追加した（許可された項目。factory と `bindingProvenanceOf(` の token の禁止は維持）。entry の順序の静的検査を「provenance → pairing → cwd contract → root identity → executable identity → start」に厳しくした。binding の記録の静的検査を1件追加した。
  - 既存の期待値: binding の trace と chain の event の列の先頭に `CWD_CONTRACT_BOUND` が加わったので、index を1つずらした。対象の event は同じ。
  - provider による cwd の不一致は、起動の後の Evidence での検出から、起動の前の REFUSED（`cwd_contract_mismatch`、起動要求0件）に変わった（厳しくした）。
  - fixture: provider の fake の operations と entry の `RootProbe.identity` は、test root の実の dev / ino / uid を読む（読み取りだけ）。
- 試験: `npm test` 786件 → 789件。
- 変異 15件:
  - 検出 12件: binding 5件、entry 7件（P8 は所有者の不一致の試験を追加して検出）。
  - 観測上同値 3件。P7（record の type の検査）は、作成時の trace の唯一の event が常に binding の `CWD_CONTRACT_BOUND` なので同値。K1 / K2（chain の不変条件）は、binding が record を常に先頭に置き、`CHILD_CWD_CONFIGURED` も同じ contract から作るので同値。binding が退行した場合（B1 / B2）は、これらの試験で検出される。
