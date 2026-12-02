# @phantom-repro/runner-controller (B2-P1a)

Task B Runner Controllerの純粋な関数（Authorization `TASK_B_B2_P1A_RUNNER_POLICY_ONLY`、Human Decision `HD_B2P_14_B2_P1A_IMPLEMENTATION_AUTHORIZED`）。設計は `.kiro/specs/02-isolated-runner-evidence/b2-p0-design-closure.md` と `b2-p1-authorization-proposal.md`。

使わないもの: VM・Lima・network・child process・時計・timer・filesystemへの書き込み。Task A（`@phantom-repro/verifier-core`）は公開APIを読むだけ。Measured Verificationは `DISABLED` のまま。

| module | 内容 | 出典 | 受入 |
|---|---|---|---|
| `policy.ts` | Private Runner Policy v1（閉じたschema、`runner-policy/v1`、canonical JSONのSHA-256、未知のfieldの拒否、`FRESH_VM_PER_TRIAL`・並列度1の固定） | b2-p0 §3.1・§3.2.1、HD-B2P-04 | B2P-ACC-51・03 |
| `admission.ts` | `trialBound`・`scenarioBound`・Admission Estimate、Private AdmissionDecision（拒否ではRunRecordを作らない） | §3.2.2・§3.2.3 | B2P-ACC-03 |
| `deadline.ts` | Run Deadline（注入された単調時計の値）、`cleaned` / `recovery_required` | §3.2.4・§3.2.6 | B2P-ACC-08 |
| `trial-outcome.ts` | `TRIAL_WALL` / `RUN_DEADLINE` / `NOT_STARTED_RUN_DEADLINE` / `STOPPED_BEFORE_TARGET_RUN_DEADLINE` とRunRecordの要否 | §3.2.5 | B2P-ACC-09 |
| `resource-invariant.ts` | `memory.max ≥ diskLimit + workingMemory`（T-B）と T-Aの式。既定値の採用は組み合わせと前提条件の構造だけを検査し、常に `NOT_ADOPTED` / `NOT_VERIFIED`（P1aではHuman Decisionと実測Evidenceの真正性を検証できないため。`ADOPTED_RESOURCE_DEFAULTS` は空） | §5.3 | B2P-ACC-20・21 |
| `method-consistency.ts` | Task Aの `validateRuntimeProfile`・`validateReproContract` を先に通す。どちらかが失敗すれば `ARTIFACT_VALIDATION_FAILED`（methodIdは比べない）、両方が通った後の不一致だけが `ENGAGEMENT_METHOD_MISMATCH`。2つの理由は同時に出ない | §2.3、HD-B2P-02 | B2P-ACC-35 |
| `statistics.ts` | 通常の中央値・最大・p90（nearest rank、10件未満は `NOT_ESTABLISHED`） | §4.2・§7 | B2P-ACC-06 |
| `vm-overhead.ts` | 区間の合計（`TRIAL` を含めない、重なり・欠落・逆転は `VERIFY_ERROR`） | §3.2.2・§4.2 | B2P-ACC-10 |
| `reasons.ts` | 私的な閉じた語彙（Task Aの理由コードとは別） | §3.2.3・§3.2.5、design.md §9.4 | B2P-ACC-50・52 |

## B2-P1b＋P1d（Authorization `TASK_B_B2_P1BD_OFFLINE_ONLY`、オフラインのみ）
| module | 内容 | 出典 | 受入 |
|---|---|---|---|
| `state-machine.ts` | design.md §7.1の13状態・24遷移（表の外は拒否）。HD-B2P-17: 表は変えない | design.md §7.1 | B2P-ACC-60 |
| `ledger.ts` | write-ahead run ledger（canonical JSONの行、SHA-256のchain、replayで全規則を再検査、途中で切れた最後の行の検出）、試行ごとのVMの資源のlifecycle、回収の判断 | design.md §7.2、b2-p0 §3.2.4・§4.1 | B2P-ACC-01・02・61・62 |
| `ledger-store.ts` | storeのinterface（B2-P1cで試験用の実装は `src/testing/` へ移動） | — | — |
| `controller-core.ts` | 注入したbackend・単調時計・取消の上のControllerの核。Admission・Run Deadline・runtimeのgateの統合、crashの後の回収（package entryから出さない） | design.md §7.1・§7.2・§9.4 | B2P-ACC-01・02・04・63・66・67 |
| `runtime-pin.ts` | 承認済みのNode.js pin（26.13.0 linux-arm64、不変）、SHASUMS256.txt・archiveのSHA-256・tar・ELF AArch64・RuntimeProfileの版の照合、照合済みだけを通すgate | b2-p0 §1.3、design.md §8.4 | B2P-ACC-07・65・66 |
| `runtime-asset-file.ts` | 取得済みのasset（archive・SHASUMS256.txt）を読むだけ | Authorization `node_runtime_asset_offline_verification` | B2P-ACC-07 |

使わないもの: Lima / VZ、実VM、network・download、Node.jsの実行、child process、Runner Agent、実target、timer、wall clock。試験は偽のbackend・偽の時計・合成のtar.gzだけ。未実測: 実VM、実archiveの照合（`NOT_RUN`）、guest内の実行による版・archの確認、PGP署名（`NOT_PERFORMED`）。

## B2-P1c（Authorization `TASK_B_B2_P1C_OFFLINE_BACKEND_ONLY`、合成・オフラインのみ）
| module | 内容 | 受入 |
|---|---|---|
| `controller.ts` | 製品の入口 `startRun` / `recoverRun`。runtimeのgateは承認済みのpinに固定（pinの引数なし）、ledgerは `PrivateLedgerStore` だけ | B2P-ACC-70 |
| `private-ledger-store.ts` | 製品のledger store（repository外の専用directory、owner-only、symlinkの拒否、書き手のlock、容量の事前・事後の検査、directoryのfsync）。P1cでは試験用の一時directoryだけを開く | B2P-ACC-71・72 |
| `lima-command.ts` | limactlのargv（閉じた操作、shellなし）、最初から組み立てる環境変数、VM名の導出、transportの結果・一覧・構成の検査（B1の12項目） | B2P-ACC-77・78 |
| `lima-host-checks.ts` | 読み取りだけのhost check（limactl・LIMA_HOME・config dir・image） | B2P-ACC-80 |
| `lima-backend.ts` | `TrialVmBackend` のLima実装（偽のtransportだけ。実transportは拒否）、preflight、ledgerのintent / requestの独立した検査、削除の確認（B1の規則）、VM overheadの区間 | B2P-ACC-05・73〜76・79 |
| `src/testing/` | 試験専用（合成pinの入口、memory / 一時directoryのstore）。package entryから到達できない | B2P-ACC-70 |

未実測: limactlの実行・実VM・guest内の実行・製品directoryへの書き込み（`NOT_RUN`）。実archiveの読み取りだけの照合は `VERIFIED_OFFLINE`・`APPROVED_PIN`。

## B2 Real Execution Readiness（Authorization `TASK_B_B2_REAL_READINESS_CODE_ONLY`、codeだけ）
| module | 内容 | 受入 |
|---|---|---|
| `process-transport.ts`・`real-transport-entry.ts` | 実transportの論理（argvだけ、shellなし、固定の環境変数、停止の契約、閉じた理由の分類）。process adapterは注入でsrcに実装なし。AUTHORIZEDの判定からだけ作れる（この範囲では不可） | B2P-ACC-81〜84 |
| `transport-authority.ts` | transportとadapterの登録簿（自己申告の `kind` を信用しない）。package entryから出さない | B2P-ACC-84 |
| `execution-gate.ts` | Human-gatedの実行の入口（常にREFUSED）と実行の後のbinding | B2P-ACC-85 |
| `run-session.ts` | private ledgerとControllerのsession（開始・終了・crash・回収、stale lockの自動解除なし） | B2P-ACC-86 |
| `smoke-one-vm.ts` | 1-VM Smokeの受入・Guest Agentなし・VM 1台の上限・判定（計画だけ、実機は `NOT_RUN`） | B2P-ACC-88 |


## B2 Pre-Smoke Hardening（Authorization `TASK_B_B2_PRE_SMOKE_HARDENING_CODE_ONLY`、codeだけ）
| module | 内容 |
|---|---|
| `human-authorization.ts` | Ed25519の署名つきHuman Authorization（信頼の起点・時計・失効・replay・commit / code digest / pin / VM 1台 / private data rootへの結び付け）。信頼の起点と信頼できる時計が無いので製品の検証は常にREFUSED。試験の鍵の結果は `TEST_ANCHOR` で製品に通らない |
| `code-integrity.ts` | `.git` を読むだけのHEADと、`src/`＋`package.json` のcode digest。実行の文脈のsnapshot |
| `run-registry.ts` | Private Run Registry（write-aheadの登録、最終状態とledger digestの記録、孤立 / 欠落 / stale lock / 未close / 不一致の監査、run IDとnonceの再利用の拒否）。試験用のrootだけ |
| `execution-gate.ts` | 検証済みの認可・snapshot・Registryを入力にしたGate（BEFORE_TRANSPORT / BEFORE_RUN）と実行の後のbinding。製品は常にREFUSED |
| `execution-orchestrator.ts` | 1-VM Smokeの固定の順序（`executeOneVmSmoke`、常にREFUSED）。核と試験の能力（`src/testing/orchestrator-for-tests.ts`）はpackage entryから出さない |
| `process-supervisor.ts` | timeout → TERM → grace → KILL → 回収の監視の論理（`ProcessPrimitive` interfaceの上）。OSのbindingは無い（P0 Blocker） |
| `smoke-one-vm.ts` | 観測の発行（`observeSmokeRun`）とEvidenceのclassの導出。発行していない観測は `NOT_VERIFIED` |

未実測: 子process・limactl・VM・guest内の実行・本番のledger（`NOT_RUN`）。実機のSmokeは `NOT_RUN`。

## B2 Async Execution Boundary（Authorization `TASK_B_B2_ASYNC_BOUNDARY_HARDENING_CODE_ONLY`、codeだけ）
| module | 内容 | 状態 |
|---|---|---|
| `controller-core.ts` | Controllerの規則を1つのgeneratorに書き、同期 `runController` と非同期 `runControllerAsync` で駆動 | IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `lima-backend.ts` | `LimaBackendLogic` を同期 `LimaBackend` と非同期 `AsyncLimaBackend` で駆動。削除は取り消さない。回収できない子があれば削除を確認しない | IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `async-process-supervisor.ts` | 非同期の監視の状態機械（TERM → grace → KILL → 回収の上限）。`AsyncProcessPrimitive` / `ExecutionTimer` はinterfaceだけ | IMPLEMENTED・SYNTHETICALLY_VERIFIED（OSのbindingは NOT_AUTHORIZED） |
| `async-process-transport.ts` | 非同期の実transport（承認済みadapterだけ・集合は空）。`CANCELLED`・`REAP_UNCONFIRMED` | IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `trusted-capabilities.ts` | 製品のcapabilityは内部で作る（常に拒否）。発行された集合だけ | IMPLEMENTED |
| `measured-evidence.ts` | Measured Evidenceの11の条件（常に NOT_VERIFIED） | IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `async-execution-orchestrator.ts` | 非同期の1-VM Smokeの入口 `executeOneVmSmokeAsync`（常にREFUSED） | IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `code-integrity.ts` | Execution Integrity Manifest v2 | IMPLEMENTED・SYNTHETICALLY_VERIFIED・実repositoryは VERIFIED_OFFLINE |

同期の実transportと同期の製品の入口は退役した（常に拒否）。設計とThreat Modelは `.kiro/specs/02-isolated-runner-evidence/b2-async-execution-boundary.md`。実機の1-VM Smokeは `NOT_RUN`。

## B2 OS Binding & Execution Safety Closure（Authorization `TASK_B_B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY`、codeだけ）
| module | 内容 | 状態 |
|---|---|---|
| `run-permit.ts`・`controller.ts` | 公開の製品入口はpermit必須（同期の `startRun` は退役）。permitはgate付きの非同期orchestratorだけが発行（この範囲では不可） | IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `async-process-supervisor.ts` | Start Ticket・起動の期限・遅れた起動の回収・取り消せるtimer・process group・失敗の記録 | IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `os-process-binding.ts` | `node:child_process` の唯一のimport。spawn（shellなし・新しいgroup・環境変数の写し） | IMPLEMENTED（source only）。実OSは NOT_RUN。到達不可 |
| `os-clock-timer.ts` | 単調時計とExecution Timer | IMPLEMENTED（source only）。到達不可 |
| `vm-config-writer.ts` | VM構成の原子的で上書きしない書き込み | IMPLEMENTED（試験の一時directoryだけ）。到達不可 |

## B2 Process Ownership & Recovery Safety Closure（Authorization `TASK_B_B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY`、codeだけ）
| module | 内容 | 状態 |
|---|---|---|
| `async-process-supervisor.ts` | signalの権限（子の終了の後はsignalなし）、`ProcessOwnershipRegistry`（上限つきの所有の記録）、遅れた起動の回収の確認、`handleState` | CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `os-process-binding.ts` | 所有token、終了の観測の前だけsignal、signal 0は「消えた」だけを信頼、最初に付けるlistener、観測者の保持 | CODE_IMPLEMENTED（source only）。実OSは NOT_RUN。到達不可 |
| `vm-config-writer.ts` | intent・hard linkでの公開・dev / inodeの所有の記録・reconcile・故障の注入 | CODE_IMPLEMENTED（試験の一時directoryだけ）。到達不可 |
| `async-execution-orchestrator.ts` | 未解決の所有（`process_ownership_unconfirmed`）と構成のfile（`config_orphan_unresolved`）でrunを閉じない | CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED |

## B2 Durable Ownership & Final Safety Closure（Authorization `TASK_B_B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY`、codeだけ）
| module | 内容 | 状態 |
|---|---|---|
| `ownership-journal.ts` | run ごとの Durable Ownership Journal（SHA-256 の連鎖、fsync、fail-closed の replay） | CODE_IMPLEMENTED（試験の private root だけ）・SYNTHETICALLY_VERIFIED |
| `async-process-supervisor.ts` | 起動の前の同期的な slot の予約と START_INTENT、全ての監視の連鎖の catch（`OWNERSHIP_WATCH_FAILED`） | CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `run-registry.ts` | journal の作成、close / 回収 / 監査での検査、`unresolvedOwnership(runId)` | CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `vm-config-writer.ts` | identity の状態（live fd / 記録 / birth time の欠如・不安定 / 不一致 / 確かめられない） | CODE_IMPLEMENTED（試験の一時directoryだけ） |

API の変更: `ProcessOwnershipRegistry` は `open()` の代わりに `reserve()`・`discard()`・`unconfirmed()`・`resolve()`・`log()`・`attachJournal()` を持ち、`OwnershipRecord.slot` を返す。`RunHandle.journal` を追加。Measured Evidence の条件は13。詳細は `b2-async-execution-boundary.md` §24〜§27。

## B2 Limited OS Process Lifecycle Harness Preparation（Authorization `TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY`、Test専用・codeだけ）
`test/os-lifecycle-harness/` は製品ではない（package entryから到達しない、`src/` の変更なし）。`npm test` では `test/os-lifecycle-harness.test.ts` が偽のprimitiveと仮想の時計だけで動かす。
| module | 内容 | 状態 |
|---|---|---|
| `gate.ts` | 実行用Entry `runRealOsLifecycleHarness`（常に `REFUSED`、環境変数・argv・設定は無視） | CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `allowlist.ts`・`isolation.ts` | `/usr/bin/true`・`/usr/bin/sleep` と固定の引数・環境変数、実行物の同一性、試験のroot・書き込み先・上限 | CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `observer.ts`・`emergency-stop.ts`・`harness.ts` | 起動の前の検査、signalのguard、Emergency Stop、Cleanup / Recovery Assessment（既存のSupervisor・Journal・Registryをそのまま使う） | CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `scenarios.ts`・`evidence.ts` | HS-01〜08とROS Matrix、Evidence Schema（製品のMeasured Evidenceと別、`REAL_OS_VERIFIED` は生成しない） | CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED |

実OSでの動作は全て `NOT_RUN`。設計は `.kiro/specs/02-isolated-runner-evidence/b2-limited-os-harness.md`。

## B2 Limited OS Execution Preparation（Authorization `TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY`、Test専用・codeだけ）
| module | 内容 | 状態 |
|---|---|---|
| `test/os-lifecycle-harness/real-entry.ts` | HS-01の実OS用Entry `prepareRealOsHs01Execution`（データだけ、常に `REFUSED`）、条件のデータ検査、受入計画とBlocker | CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `test/os-lifecycle-harness/real-os-evidence.ts` | REAL_OS_VERIFIEDの13の条件 `assessRealOsEvidenceEligibility`、発行 `issueRealOsVerifiedEvidence` は常に `REFUSED` | CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `.github/workflows/os-lifecycle-harness.yml` | 手動のdispatchだけ、jobは `if: false`、拒否のstepだけ | INERT（Environmentの保護はNOT_PROVEN） |

提案は `.kiro/specs/02-isolated-runner-evidence/b2-limited-os-hs01-execution-proposal.md`。

## B2 HS-01 Real OS Safety Closure（Authorization `TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY`、codeだけ）
| module | 内容 | 状態 |
|---|---|---|
| `src/os-process-binding.ts` | `createHs01ProcessPrimitive`（子のcwdの明示、root同一性の再確認、PROBE_ONLY）、`bindingProvenanceOf`、`bindingTraceOf`。汎用のprimitiveは不変。srcとpackageのentryから到達しない | CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED（fakeのOS operations） |
| `test/os-lifecycle-harness/event-chain.ts` | binding traceとjournalのreplayの対応、8つの不変条件 | CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| `test/os-lifecycle-harness/real-os-evidence.ts` | `assessRealOsEvidenceAuthenticity`、発行は常に `REFUSED` | CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED |

API の変更: `AsyncProcessHandle.signalGroup(sig, token)` は `SENT`・`FAILED`・`AUTHORITY_LOST`・`ALREADY_SENT`、`probeGroup()` は `GONE`・`PRESENT_OR_REUSED`・`UNKNOWN`、`release()` は `RELEASED`・`OBSERVER_RETAINED` を返す。`SupervisedRun.releaseOk` は `handleState` に置き換えた。`ConfigWriter.recoveryRequired?()` は任意（無ければ回収するものなし）。詳細は `b2-async-execution-boundary.md` §18〜§22。

互換性: `startRun()` は常に `sync_execution_path_retired`、`startRunAsync()`・`recoverRun()`・`recoverRunAsync()` はpermitが無ければ拒否する。合成の試験は `src/testing/` の入口を使う。

全ての時間はmsの、資源はMiBの安全な整数。不正な入力・未知の値・有限でない値・overflowはfail-closed。計算できない値は `NOT_COMPUTABLE` と記録し、推定で埋めない。

## 暫定の実装規則（製品のDefaultsではない）
次の値はB2-P1aの実装で置いた暫定の規則で、測定済みの製品のDefaultsでも、Human Decisionで採用した値でもない。変えるときはHuman Reviewを経る。
| 規則 | 値 | 根拠と状態 |
|---|---|---|
| p90の方式 | nearest rank（`ceil(0.9 n)` 番目） | 設計に方式の指定が無いため実装で選んだ。`PROVISIONAL` |
| p90に必要な件数 | 10件（`P90_MINIMUM_COUNT`）。未満は `NOT_ESTABLISHED` | 10件で上に1件が残る最小の件数。統計の妥当性は未評価。`PROVISIONAL` |
| `trialWallHardMax` の上限 | 5000 ms（`MEASURED_TRIAL_WALL_ENFORCEMENT_MAX_MS`）。超えるPolicyは `POLICY_INVALID` | b2-p0 §3.3 W-B1 / W-C: wallの強制は5 sまでしか実測していない。長いwallの実測（B2P-ACC-23）とHD-B2P-05まで上げない。`PROVISIONAL_UPPER_LIMIT`（製品の既定のwallではない） |
| 資源の既定値 | 無し（`productResourceDefault()` = `NOT_ESTABLISHED`） | HD-B2P-16は未決。EC-03の候補（memory 128 / disk 64）は不変条件を満たさない |
| 試験のPolicyの値 | `test/support/fixtures.ts` の値 | 合成の架空値。Human Policyの値でも実測でもない |

試験: `node --test "packages/runner-controller/test/**/*.test.ts"`（合成の入力だけ）。型検査: `tsc -p packages/runner-controller/tsconfig.json`。
