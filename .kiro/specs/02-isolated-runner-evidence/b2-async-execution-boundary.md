# B2 Async Execution Boundary & Trusted Adapter Hardening（設計・Threat Model・状態）

- Date: 2026-11-05
- Authorization: `TASK_B_B2_ASYNC_BOUNDARY_HARDENING_CODE_ONLY`（Human Decision `B2_ASYNC_TRUSTED_BOUNDARY_CODE_ONLY_AUTHORIZED`、basis `09f8655`）
- 範囲: codeと合成の試験だけ。子process・limactl・VM・network・guest内の実行・本番のledgerへの書き込み・Measured Evidenceの生成は行っていない。実機の1-VM Smokeは `NOT_RUN`。

## 1. 状態の語彙
| 状態 | 意味 |
|---|---|
| `IMPLEMENTED` | srcに実装した（実行の経路が閉じていても実装はある） |
| `SYNTHETICALLY_VERIFIED` | 偽のprimitive・仮想の時計・合成のrepositoryの試験で確かめた |
| `VERIFIED_OFFLINE` | 実在のfileを読むだけで確かめた（実行なし） |
| `NOT_RUN` | 実行していない（実機の受入） |
| `NOT_PERFORMED` | 行っていない手続き（PGP署名の検証など） |
| `NOT_AUTHORIZED` | この範囲では禁止（OSのbinding、実行の有効化など） |

## 2. 非同期の境界（Async Interface Diagram）

```mermaid
flowchart TD
  REQ["AsyncSmokeRequest（dataだけ）"] --> ORCH["executeOneVmSmokeAsync<br/>（固定の順序・常にREFUSED）"]
  ORCH --> CTX["snapshotExecutionContext<br/>HEAD + Manifest v2"]
  ORCH --> AUTH["verifyHumanAuthorization<br/>（信頼の起点なし → REFUSED）"]
  ORCH --> REG["PrivateRunRegistry<br/>lock・監査・write-ahead"]
  ORCH --> GATE["evaluateExecutionGate<br/>BEFORE_TRANSPORT / BEFORE_RUN"]
  ORCH --> CAPS["productionExecutionCapabilities<br/>（常に拒否: OS binding・timer・clock・config writer なし）"]
  CAPS -.-> T["AsyncRealLimaTransport<br/>（承認済みadapterだけ・集合は空）"]
  T --> AD["SupervisedAsyncProcessAdapter"]
  AD --> SUP["superviseProcessAsync<br/>状態機械"]
  SUP --> PRIM["AsyncProcessPrimitive<br/>（OSの実装なし）"]
  SUP --> TIMER["ExecutionTimer<br/>（OSの実装なし）"]
  ORCH --> CTRL["runControllerAsync<br/>（同期と同じgenerator）"]
  CTRL --> GB["AsyncGuardedBackend<br/>1台の上限・再確認"]
  GB --> LB["AsyncLimaBackend<br/>（同期と同じLimaBackendLogic）"]
  LB --> T
  ORCH --> MEAS["assessMeasuredEvidence<br/>（常にNOT_VERIFIED）"]
  ORCH --> OBS["observeSmokeRun / evaluateSmoke"]
```

- 同じ規則を二重に書かない: Controllerの規則は `controllerSteps`（generator）に1回だけ書き、`runController`（同期）と `runControllerAsync`（非同期）が駆動する。Lima backendの規則も `LimaBackendLogic` に1回だけ書き、`LimaBackend` と `AsyncLimaBackend` が駆動する。
- 同期の実行の経路は退役: 同期の `RealLimaTransport.fromExecutionDecision` は常に例外（`sync_transport_retired`）、同期の `executeOneVmSmoke` は何も読まずに `SYNC_PATH_RETIRED` を返す。同期の核は試験と同期／非同期の比較のために残す。

## 3. 実行の経路（Execution Path、`executeOneVmSmokeAsync`）
1. CONTEXT（HEAD＋Manifest v2）→ 2. AUTHORIZATION（private rootに触れる前）→ 3. REGISTRY（排他lock、nonceのreplay）→ 4. RECOVERY_AUDIT → 5. GATE_BEFORE_TRANSPORT（live policyはrepositoryから読む）→ 6. CONTEXT_CHANGED（再確認）＋RUN_REGISTRATION（空のledger fileを含むwrite-ahead）→ 7. TRUSTED_ADAPTER（決定から内部で作る）→ 8. PREFLIGHT → GATE_BEFORE_RUN → 再確認 → 9〜11. 非同期のController（1台の上限、作成・準備・targetの前に再確認、削除は常に許す・取り消さない）→ 12. Registry Close → 13. Post-run Binding・Measuredの評価。

## 4. 信頼の境界（Trust Boundary）
- 製品の入口は実装を受け取らない。process adapter・host check・config writer・単調時計は `productionExecutionCapabilities` が決定から内部で作る（この範囲では常に拒否）。呼び出し側が渡せるのはdata（path、policy、署名つきの認可）と、runを止めることしかできないcancellationだけ。
- capabilityの集合は発行された物（WeakMap）だけ。PRODUCTIONは製品の配線だけ、TESTは `src/testing/` だけが発行する（静的に検査）。発行されていない集合、起源の違う実行のcapabilityは拒否。
- 承認済みのOS adapter / primitiveの集合は空で、srcには追加する箇所が無い（静的に検査）。
- 偽のhost check・時計・adapterは製品に入らない（製品の入口に引数が無い）。試験の鍵（`TEST_ANCHOR`）、偽造したdecision、`REAL_GATED` を装った試験のtransport、試験のtransportは、measuredにならない。

## 5. 誤り・取消の流れ（Error / Cancellation Flow）
| 事象 | 扱い |
|---|---|
| 開始の前のcancellation | 起動しない（`CANCELLED_BEFORE_START` / transportは呼ばない）→ `CANCELLED` |
| 起動中のcancellation | 起動の直後に TERM → grace → KILL（timeoutを待たない） |
| 実行中のcancellation | 同上。commandの結果は `CANCELLED`（成功にしない） |
| VMの作成中のcancellation | 作成の失敗（`VM_CREATE_FAILED`）。後始末は続く |
| VMの起動中のcancellation | `STOPPED_CANCELLED` → Controllerの取消 → 削除と確認 |
| 後始末（削除・確認の一覧）の最中のcancellation | 削除は取り消さない。最後まで行う |
| timeout | TERM → grace（2 s）→ KILL → 回収の上限（5 s）。回収できなければ `REAP_UNCONFIRMED` |
| 回収できない子 | その後の削除の確認を全て拒否（`unreaped_process_present`）→ `recovery_required` |
| 後始末の失敗 | `DELETE_UNCONFIRMED` → `recovery_required`。`DELETE_VERIFIED` に昇格しない。次のrunはRECOVERY_AUDITで拒否 |
| 例外（crash） | lockを残す。次のsessionは `registry_locked`。運用者がtokenで外した後もRECOVERY_AUDITで回収を要求 |

## 6. 非同期のprocess監視（状態機械）
`START → RUNNING → EXITED`、`START → START_FAILED | SPEC_REJECTED | CANCELLED_BEFORE_START`、`RUNNING → TIMEOUT | CANCEL_REQUESTED → SIGTERM_REQUESTED → GRACE_WAIT → TERMINATED | (SIGKILL_REQUESTED → REAP_WAIT → TERMINATED | UNCONFIRMED)`。待ちは全てpromise（子の回収・timer・cancellation）で、polling・busy wait・`spawnSync`・worker・`Atomics.wait` を使わない。

### 将来のOS Bindingの契約（`NOT_AUTHORIZED`、未実装）
| 責任 | 要件 | 受入（将来） |
|---|---|---|
| 起動 | `file` と `args` をそのまま、shellなし、stdin閉、stdout / stderrはpipe、環境変数は `env` だけ（継承しない）、新しいprocess group | 環境変数の継承がない、shellの解釈がない |
| 回収 | `exited` は子の回収（waitpid）の後に1回だけ、exit codeかsignal | zombieが残らない |
| signal | process group全体へ。送れなければ false（ESRCHなど） | 孫processも止まる |
| 出力 | 上限で読み取りをやめ、truncationを報告 | 上限を超えて記憶しない |
| 解放 | pipe・handleを例外の後も含めて1回だけ閉じる | fdの漏れがない |
| timer | 単調時計、`after(ms)` はms以上経ってから | wall clockの変化に影響されない |
| 承認 | 承認済みのadapter / primitiveの集合への登録は、そのbindingのreviewで1か所だけ | 静的な検査の更新を別のreviewで |

## 7. Execution Integrity Manifest v2
| 区分 | 対象 |
|---|---|
| TRUST_BOUNDARY（digestに含む） | `packages/runner-controller/src/**`・`packages/verifier-core/src/**`（`.ts` だけ。他の種類のfileは拒否）、両packageの `package.json`、rootの `package.json`・`package-lock.json`・`prep-policy.json`、runtimeの第三者依存 `canonicalize`（`package.json`＋`lib/**`。導入版 = lockfile = 宣言）、workspace link `node_modules/@phantom-repro/verifier-core` → `packages/verifier-core` |
| EVIDENCE_ONLY（記録だけ） | 開発用の依存の固定版（typescript・@types/node・undici-types） |
- digest = `eim-v2:sha256:<hex>`（形式名＋改行＋TRUST_BOUNDARYのcanonical JSON）。v1（`sha256:`、runner-controllerのsrcとpackage.jsonだけ）と未知の形式は拒否し、v1へfallbackしない。
- Runtime pin（Node.js pin・Lima版）はsrcの宣言なので、srcの一部として含まれる。

## 8. Measured Evidenceの発行の条件
`trusted_human_authorization`・`audited_execution_identity`・`approved_runtime`・`production_capabilities`・`approved_os_process_adapter`・`process_lifecycle_evidence`・`transport_command_results`・`durable_private_ledger`・`vm_lifecycle_evidence`・`cleanup_verified`・`post_run_binding` が全て揃ったときだけ `ELIGIBLE`（発行した物だけ有効）。`REAL_GATED` だけではmeasuredにしない（`unverified`）。この範囲では常に `NOT_VERIFIED`。

## 9. Threat Model
| 脅威 | 対策 | 残るリスク |
|---|---|---|
| 呼び出し側が偽のadapter / host check / 時計を渡す | 製品の入口は実装を受け取らない。capabilityは発行された物だけ | 同じprocessの悪意あるcodeはmoduleやbuilt-inを書き換えうる |
| 自己申告の結果（`kind: 'real'`、`REAL_GATED` 風の値） | 登録簿（WeakMap）、backendはflagがfalseの間REAL_GATEDを拒否 | 同上 |
| 偽造したprocessの結果 | 閉じた形の検査、矛盾は契約違反、lifecycle recordの出所の照合 | 承認済みprimitiveが嘘をつく場合（将来のbindingのreview） |
| 試験の成功の昇格（synthetic → measured） | classは導出、発行した観測・評価だけを受け付ける | — |
| codeの差し替え（実行の前・最中） | Manifest v2を実行の前後と作成 / 準備 / targetの前に再計算 | 読み込み済みのmoduleは読み直さない。process開始から最初のsnapshotまでは署名つきのdigestとの比較だけ |
| 依存の差し替え | lockfile・導入版・宣言の一致、依存のfileのdigest | `node_modules` の他のpackage（開発用）は記録だけ |
| 回収できない子process | `REAP_UNCONFIRMED`、削除の確認を拒否 | OSのbindingが正しくprocess groupを扱うこと（将来のreview） |
| stale lock・PIDの再利用 | lockは自動で外さない、運用者がtokenで外す | 所有processの生存の確認は設計だけ |
| ledgerの削除・改ざん | 空のledger fileを最初から作る、監査が欠落・破損・digestの不一致を拒否 | 同じuserの権限のcodeはregistryとledgerを一緒に書き換えうる（暗号的な真正性ではない） |
- JavaScriptの同じprocessの中で悪意あるcodeが動く場合、private field・WeakSet・非公開のexportはOSの隔離と同じではない。この境界は誤った配線と公開APIの誤用に対するもの。

## 10. Known Limitations
- OSのprocess binding・実行用のtimer・単調時計・VMの構成のwriterは無い（`NOT_AUTHORIZED` / 未実装）。製品の実行は常にREFUSED。
- Guest Agentは同期のinterfaceのまま（B2-P2）。
- 仮想の時計の試験は、OSのsignalの配送やprocess groupの振る舞いを確かめない。
- 同期の経路は、実行中のcommandをcancellationで止められない（同期のcommandにはその時点が無い）。共通の規則（`CANCELLED` → `STOPPED_CANCELLED`）は同じ。

---

# B2 OS Binding & Execution Safety Closure（2026-11-05、Authorization `TASK_B_B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY`）
- Human Decision: `B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED`（basis `f4a1ecf`、監査 88/100 `ACCEPTED_WITH_CONDITIONS` の条件への対応）。
- 範囲: codeと合成の試験だけ。子processの起動・signalの配送・実OSのprocess lifecycleの試験・limactl・VM・network・本番のledger・実行の有効化は行っていない。

## 11. 状態の一覧（この段階）
| 対象 | 状態 |
|---|---|
| 公開の製品入口の閉鎖（permit） | IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| 起動の所有権（Start Ticket）・起動の期限・遅れた起動の回収 | IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| 取り消せるtimer・絶対の期限・単一の確定・二重のsignal / releaseなし | IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| process groupの残存の検査 | IMPLEMENTED・SYNTHETICALLY_VERIFIED |
| OS Process Binding（`src/os-process-binding.ts`） | IMPLEMENTED（source only）。偽のOS操作での契約の試験は SYNTHETICALLY_VERIFIED。実OSでの動作は NOT_RUN。製品への登録は NOT_AUTHORIZED |
| Monotonic Clock / Execution Timer（`src/os-clock-timer.ts`） | IMPLEMENTED（source only）。偽の操作で SYNTHETICALLY_VERIFIED。実時計・実timerでは NOT_RUN |
| VM Config Writer（`src/vm-config-writer.ts`） | IMPLEMENTED。試験用の一時directoryで SYNTHETICALLY_VERIFIED。本番のdirectoryは NOT_AUTHORIZED |
| 製品のcapabilityの工場への接続 | NOT_AUTHORIZED（常に拒否のまま） |
| 実機1-VM Smoke | NOT_RUN（BLOCKED: §17） |

## 12. 公開APIの閉鎖（WP2）
- 監査で確認された欠陥: `startRun()` と `startRunAsync()` が任意のbackendを受け取り、gate付きのorchestratorを迂回できた。
- 修正: 同期の `startRun()` は退役（常に `sync_execution_path_retired`）。`startRunAsync()`・`recoverRun()`・`recoverRunAsync()` は、渡されたrun id・store・backend・clock・cancellationと同一の物に結び付いた1回だけのpermit（`run-permit.ts`）を要求する。permitを発行できるのは、BEFORE_RUNのgateの後の非同期orchestratorだけで、製品の決定（AUTHORIZED）と `REAL_EXECUTION_ENABLED` が要る（この範囲では発行できない）。回収のpermitは製品のcapabilityでだけ発行でき、これも発行できない。
- 回収も閉じた理由: 回収はbackendの答えから `DELETE_VERIFIED` を記録するので、信頼できないbackendは確認済みの後始末を偽造できる。
- 互換性への影響: 署名は `permit` の任意fieldが増えただけ。これらの入口を自分のbackendで使っていた呼び出し（同期のsession、回収のsession、試験）は `RUN_START_REFUSED` / `RECOVERY_REFUSED` になる。合成の試験は `src/testing/`（`startRunAsyncForTests`・`recoverRunForTests`・`recoverSessionForTests`）を使う。迂回できる別の公開APIは残していない（静的に検査）。

## 13. 起動と終了の状態機械（WP3 / WP4）
- 起動は所有権つき: `requestStart()` は同期にStart Ticketを返す。起動の待ちは期限つき（既定 10 s）。期限を過ぎても未決のticketは手放さず、後で子が現れたら（遅れた起動）process groupへSIGKILLを送り、handleを解放する。そのrunは `CHILD_STATE_UNCONFIRMED`。
- 状態: `START_REQUESTED → START_PENDING → START_CONFIRMED → RUNNING → EXITED → REAP_CONFIRMED → GROUP_GONE`。起動の結果は `START_FAILED_NO_CHILD`（子が無いことが確か）、`START_STATE_UNKNOWN`（失敗したが子があり得る、またはprimitiveの例外）、`START_TIMEOUT_UNKNOWN`（期限内に決まらない）を区別する。起動中の取消は `CANCEL_REQUESTED_DURING_START` → 遅れた起動を待つ（既定 5 s）→ `LATE_START_CONFIRMED` なら終了処理、来なければ不明。
- 終了: `TIMEOUT | CANCEL_REQUESTED → TERMINATION_REQUESTED → SIGTERM_REQUESTED → GRACE_WAIT → (REAP_CONFIRMED | SIGKILL_REQUESTED → REAP_WAIT → REAP_CONFIRMED | CHILD_STATE_UNCONFIRMED)`。送れなかったsignalは `SIGTERM_FAILED` / `SIGKILL_FAILED`。子の終了の後もgroupの成員が残れば `GROUP_MEMBERS_PRESENT` → groupを終了 → `GROUP_GONE` か不明。
- timer: 全ての待ちは絶対の単調時刻の期限で、勝敗が決まった時点で取り消す（disposeはprocessを止めない）。各signalは1回まで、releaseは1回だけ、signal・出力・releaseの失敗は記録して成功にしない。待ちのpromiseのrejectも不明として扱う（未処理のrejectなし）。
- 分類: `CHILD_STATE_UNKNOWN`・`GROUP_STATE_UNCONFIRMED`・`RELEASE_FAILED`・`OUTPUT_UNAVAILABLE` を追加。`REAP_UNCONFIRMED`・`CHILD_STATE_UNKNOWN`・`GROUP_STATE_UNCONFIRMED`・`RELEASE_FAILED`・`ADAPTER_THREW` は「子が残り得る」理由（`PROCESS_OWNERSHIP_UNCONFIRMED_REASONS`）。`ADAPTER_THREW` を「子なし」と見なさない。

## 14. Cleanup / Recoveryの統合（WP7）
| 事象 | 結果 |
|---|---|
| 子の状態が不明 / 回収の未確認 / groupの残存 / handleの解放の失敗 / adapterの例外 | backendは削除を確認しない（`unreaped_process_present`）→ `recovery_required`。orchestratorはrunを閉じない（`process_ownership_unconfirmed`）→ 次のrunは RECOVERY_AUDIT で拒否 |
| 削除の未確認 | `recovery_required`（`DELETE_VERIFIED` に昇格しない） |
| 起動中 / 後始末中のcrash | lockが残る。運用者がtokenで外した後もRECOVERY_AUDITが回収を要求 |
| preflightの最中の所有権の不明 | NO_LEDGER_RECORDSでも閉じない |
| 全てが確認された後始末 | `cleaned`（Registryが閉じる） |

## 15. OS Process Binding（source only、WP5）
- `node:child_process` をimportするのは `src/os-process-binding.ts` だけ。srcのどこからもimportされず、package entryにも製品のcapabilityの工場にも無く、承認済みadapter / primitiveの集合は空のまま（静的に検査）。import時には何も実行しない。
- 設計: `spawn(file, args, { shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: <承認された環境変数の写し>, windowsHide: true })`。`detached: true` で新しいprocess group（setsid）を作り、signalは負のpgidへ送る。
- 起動の結果: `'spawn'` → STARTED。pidの無い `'error'` → NO_CHILD（libuvが子を作れなかった、またはexecの失敗を自分で回収した）。引数の検証の同期の例外 → NO_CHILD。他の例外、pidのある `'error'` → 不明。
- `exit` と `close` を区別する: `'exit'` = 直接の子が終わりlibuvが回収した。`'close'` = stdioが閉じた（groupの成員がpipeを持ち続けると遅れる）。回収は `'exit'` で判断し、groupの成員はsignal 0で別に確かめる（ESRCH → 居ない、成功 / EPERM → 居る、他 → 不明）。
- 出力は上限で切り、上限の後も読み続けて捨てる（子がpipeで止まらない）。releaseはlistenerを外しpipeを壊す（1回だけ）。
- 試験: 偽のOS操作（`startChild`・`signalGroup`）だけで、実際の起動とsignalは呼ばない。実OSでの動作は `NOT_RUN`。

### Threat Model（追加）
| 脅威 | 対策 | 残るリスク |
|---|---|---|
| PID / PGIDの再利用 | groupの検査は「居る」側に倒れる（未確認）。signalは未回収の子を所有している間かその終了の直後だけ | 全成員の死後に再利用されたpgidへの遅いsignal |
| `detached` の子はControllerの死で止まらない | runは閉じず、運用者の回収が要る | Controllerのcrash中は子が動き続ける |
| signalの配送の失敗 | 記録し、回収を確認できなければ未確認 | — |
| Node.jsで証明できない回収 | 直接の子（libuvの回収）とgroupの空（ESRCH）だけを報告。それ以上は確認済みとしない | groupを離れた孫（setsidし直したprocess）は見えない |
| 同一のNode.js processの中の悪意あるcode | 対象外（module・built-inを書き換えうる）。WeakMap / private fieldはOSの隔離ではない | 同左 |

## 16. Monotonic Clock / Execution Timer / VM Config Writer（WP6）
- 時計: 作成時からのms（単調なns源）。安全な整数で減らない。減る・整数でない・読めない読み取りは恒久のFAULT（以後 -1、Controllerは無効な時計として止まる）。期限の加算のoverflowは拒否。wall clockではない（Human Authorizationの有効期間には使えない）。
- timer: 絶対の期限、1回だけ解決、disposeでhandleを解放、早すぎる発火は検出して再設定（drift）、長い待ちは段に分ける。
- Config Writer: repository外の専用directory（owner-only、symlinkなし、利用者の所有）、`prc-<16 hex>.yaml` の名前だけ、上書きしない（一時file → fsync → hard linkで公開、既存なら失敗）、directoryのfsync、書いた内容のSHA-256で検証、自分が書いた変更されていないfileだけを片付ける。この範囲では試験用の一時directoryだけ（`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED = false`）。

## 17. Real 1-VM Smokeの前に残るもの（BLOCKED）
| 事項 | 状態 |
|---|---|
| 実OS Bindingの検証（起動・signal・回収・process group・出力・release） | NOT_RUN（`os_process_binding_execution`・`actual_process_signal_delivery` はdenied） |
| 製品のcapabilityの工場への接続（binding・時計・timer・config writer）と承認済みadapter / primitiveの登録 | NOT_AUTHORIZED |
| Trusted Wall Clockの方式 | 未決定 |
| Human Trust Anchor（人間の鍵の公開） | 未（空） |
| Production Private Root（Registry・ledger）と本番のconfig directory | 未決定 |
| Runtime / Lima環境の整合（Lima 2.2.1・Node.js pin・image） | NOT_RUN |
| 最小の環境変数でのlimactlの動作 | NOT_RUN |
| Human Authorizationの署名（監査済みcommitのManifest v2 digest） | 未 |
| Measured Evidenceの実証（12の条件） | NOT_RUN |
| 製品の回収の入口（回収のpermitを発行するorchestrator）と運用者の手順の確認 | 未実装 |
- これらが全て終わるまで、実機Smokeを承認済みとして扱わない。

---
B2 Process Ownership & Recovery Safety Closure（2026-11-05、Human Decision `B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY`、basis `c192b5a`、移行のcommit `da85888`）。OS Binding Safety Closureの監査（88/100 `ACCEPTED_WITH_CONDITIONS`）の条件への対応。code・合成の試験・文書だけ。子processの起動・signalの配送・実OSのlifecycleの試験・limactl・VM・network・本番のconfig directoryへの書き込みはしていない。

状態の語: CODE_IMPLEMENTED（codeがある）、SYNTHETICALLY_VERIFIED（偽のOS操作・仮想の時計・一時directoryで確かめた）、VERIFIED_OFFLINE（読み取りだけの照合）、NOT_RUN（未実行）、NOT_PROVEN（論証だけで実証していない）、NOT_AUTHORIZED（未承認）、BLOCKED（前提が無い）。

## 18. PGID再利用とsignalの権限（WP1）
以前（§15）は、直接の子の終了の後もgroupの成員が残っていればgroupへSIGTERM / SIGKILLを送っていた。全ての成員が終わった後にpgidが別のprocess groupに再利用されていれば、無関係なprocessへsignalを送りうる。番号（pgid）もsignal 0の成功も、所有の証明にはならない。

規則（CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED）:
- groupへのsignalは、handleの所有token（`AsyncProcessHandle.token`）が一致し、直接の子の終了がまだ観測されていない（binding: `#exitObserved` が偽で、`child.exitCode` と `child.signalCode` が `null`）間だけ送る。各signalは1回まで（`ALREADY_SENT`）。
- 終了の観測の後は、どのsignalも送らない（`AUTHORITY_LOST`）。groupはsignal 0で調べるだけ: ESRCH → `GONE`（信頼する）、成功 / EPERM → `PRESENT_OR_REUSED`（成員か再利用か区別できない）、他 → `UNKNOWN`。
- 回収の後のgroupの確認は有界（policy `groupSettleMs` 500、`groupProbeAttempts` 3）。消えなければ `GROUP_MEMBERS_PRESENT` / `GROUP_IDENTITY_UNCONFIRMED` → `SIGNAL_AUTHORITY_LOST` → `OPERATOR_RECOVERY_REQUIRED`、command は `GROUP_STATE_UNCONFIRMED`、runは `recovery_required` で閉じない。groupの残りを番号でkillしない。
- signal権限の状態: OWNED_CHILD_RUNNING・CHILD_EXITED・GROUP_MEMBERS_PRESENT・GROUP_IDENTITY_UNCONFIRMED・GROUP_GONE・SIGNAL_AUTHORITY_LOST・OPERATOR_RECOVERY_REQUIRED（bindingの `groupStates`、supervisorのtrace）。

論証（NOT_PROVEN）: libuvはSIGCHLDの処理で子を `waitpid` で回収し、同じevent loopの段でNode.jsが `exitCode` / `signalCode` を設定して `'exit'` を発行する。同期のJavaScriptはこの段と交互に実行されないので、終了が観測されていない子のpidはまだ回収されておらず（zombieを含む）、そのpid = pgidは再利用されない（POSIXはprocess groupの成員が居る間そのpgidを再利用しない）。実OSでの確認は NOT_RUN。

Node.jsで保証できないこと（NOT_PROVEN / 残るリスク）:
- 子の終了の後、groupの成員が居るのか、成員が全て終わって番号が再利用されたのかを区別できない（pidfdはLinuxだけでNode.jsのAPIに無い。macOSに相当する物はkqueueの `EVFILT_PROC` だけでNode.jsから使えない）。
- groupを離れた孫（`setsid` し直したprocess）は見えない。
- `detached` の子はControllerの死で止まらない。

比較した方式（採否は人間の判断。この範囲では実装していない）:
| 方式 | 利点 | 欠点 | 状態 |
|---|---|---|---|
| A. 現在: 終了前だけsignal、後は観測だけで `recovery_required` | 依存なし、無関係なprocessへsignalを送らない | groupの残りを自動で止められない（人間の回収が要る） | CODE_IMPLEMENTED |
| B. Linuxのpidfd（`pidfd_open`・`pidfd_send_signal`） | pidの再利用に強い | Linuxだけ、Node.jsのAPIに無い（native addonが要る）、host（macOS）で使えない | NOT_AUTHORIZED |
| C. 専用の小さなsupervisor / reaper process（groupの長、`PR_SET_CHILD_SUBREAPER` 相当で全ての子孫を回収してから終わる） | groupの寿命をsupervisorが持つので番号の再利用が起きない | 新しい実行物（native / 別の言語）、配布と監査が要る、macOSにsubreaperが無い | NOT_AUTHORIZED |
| D. cgroup v2（`cgroup.kill`） | 子孫全体を確実に止める | Linuxだけ、権限が要る、hostはmacOS | NOT_AUTHORIZED |

## 19. 遅れた起動と回収（WP2）
- `ProcessOwnershipRegistry`（Controllerのprocessの中だけ、上限 `maxUnresolved` 既定16）。起動の期限の後に結果が来ない起動、回収を確認できない子、groupが消えたと確認できない子は、未解決の記録として残る。上限に達したら新しい起動を拒否する（`START_REFUSED_UNRESOLVED_OWNERSHIP`。未解決の記録は捨てない、`pruneResolved()` は解決済みだけを捨てる）。
- 状態: START_TIMEOUT_UNKNOWN・LATE_START_CONFIRMED・TERMINATION_REQUESTED・SIGNAL_DELIVERY_FAILED・SIGNAL_AUTHORITY_LOST・REAP_CONFIRMED・GROUP_GONE・GROUP_IDENTITY_UNCONFIRMED・CHILD_STATE_UNCONFIRMED・OBSERVER_RETAINED・HANDLE_RELEASED・NO_CHILD_CONFIRMED・RESOLVED。
- 遅れて来た子: 権限がある間にSIGKILL（送っただけで回収ではない）→ 有界の回収の待ち → groupの確認 → release。`RESOLVED` は「回収の確認・groupが消えた・handleがreleaseされた」の全てが揃ったときだけ。回収されなければ観測者を残し（OBSERVER_RETAINED）、後で終了が来れば記録を進める（signalはもう送らない）。
- 遅れて解決しても、そのcommandの分類（`CHILD_STATE_UNKNOWN`）とrunの `recovery_required` は変えない（Controllerはその時点で後始末を確認しなかった）。
- `AsyncRealLimaTransport.unresolvedOwnerships` が未解決の記録の数を出し、orchestratorは `unconfirmedProcesses + unresolvedOwnerships > 0` の間runを閉じない。Measured Evidenceの `process_ownership_confirmed` も未解決の記録が0で、全てのcommandが `REAPED`・`GONE`・`RELEASED` のときだけ。
- Controllerのcrash: 記録はprocessの中だけで、crashで失われる。crashの後に監視が続くとは仮定しない。crashで閉じられなかったrunはRegistryの監査が拒否し、人間の回収が要る（§14）。

## 20. Handleのlifecycle（WP3）
- 状態: ACTIVE・EXIT_OBSERVED・CLOSE_OBSERVED・OWNERSHIP_UNCONFIRMED・OBSERVER_RETAINED・RELEASED（bindingの `lifecycle`）。
- `'error'`・`'exit'`・`'close'`・`'spawn'` のlistenerは起動の直後に最初に付け、重複したeventは無視する。起動の後の `'error'` は数える（`errorsAfterStart`）だけで、未処理のeventにならない。pipeの `'error'` は出力の失敗（`output()` が `pipe_failed` を投げる → `OUTPUT_FAILED`）。
- `release()` は常にpipeを閉じる。listenerは終了を観測した後だけ外す。観測していなければ `OBSERVER_RETAINED` を返し（終了の観測者は残る）、終了が来たときにreleaseを完了する。releaseの後も吸収するだけの `'error'` listenerを残す。二重のreleaseはしない。
- `SupervisedRun.handleState`: `RELEASED`・`OBSERVER_RETAINED`・`RELEASE_FAILED`・`NOT_APPLICABLE`（以前の `releaseOk` を置き換え）。回収済みなのに `OBSERVER_RETAINED` は契約違反。
- 記憶の上限: 未解決の記録は上限つき、出力は上限で切る。

## 21. VM Config Writerのcrash一貫性（WP4）
手順（各段は次の前にdurable、上書きはしない。CI監査の修正で改訂、§23）: 0. 一時file `.<name>.tmp-<16 hex>` を空で作り（O_EXCL）、file descriptorを書き込みの終わりまで保持し、`fstat(fd)` で同一性 {dev・ino・birth} を取る → 1. intent `.<name>.intent` {name・sha256・tmp・dev・ino・birth}（O_EXCL・fsync・directoryのfsync）→ 2. 保持したfdで本文を書きfsync → 3. hard linkで公開（既存なら失敗）、`lstat(<name>)` が保持したfdのinodeであることを確認 → 4. 所有の記録 `.<name>.owned` {format・name・sha256・dev・ino・birth}（fsync・directoryのfsync）→ 5. 一時fileとintentを消してdirectoryのfsync。所有はメモリでは4.の後だけ登録する。
- 公開の前の失敗: 一時fileとintentを消す。公開の後の失敗: 公開したfileは消さず、writerは `recoveryRequired()` = true。
- `reconcile()`（`open()` でも実行、再起動の経路）: 所有の記録とfileの同一性（dev / inode）と内容が一致 → OWNED、記録だけ → 古い記録を消す、別のinodeか内容 → REPLACED、intentだけ → 公開前の放棄として一時fileとintentを消す、intent＋file＋同じinodeの一時file → 採用（所有の記録を書く）、証明できない → ORPHAN_PUBLISHED、記録の無いfile → UNTRACKED、他 → UNEXPECTED / RECORD_MALFORMED。問題のあるfileは消さない。
- SHA-256だけでは所有の証明にならない: 同じ内容で別のinodeのfileはREPLACEDで、消さない。`removeOwned()` は消す前にdev / inodeと内容を確かめ直す。
- directoryの同一性（dev / inode）をopenで記録し、毎回の操作の前に確かめる（置き換え → DIRECTORY_REPLACED、全て拒否）。
- 故障の注入: `fault(step, name)`（`CONFIG_WRITE_STEPS`）で各段の失敗、公開の直後のcrash、一時fileの差し替え、directoryの置き換え、同じ内容の置き換え、再起動の後の孤児、片付けの失敗を一時directoryだけで試験した（SYNTHETICALLY_VERIFIED）。
- 限界（NOT_PROVEN）: fsyncとdirectoryのfsyncの耐久性はfile systemに依存する（APFSのfsyncはdeviceのcacheを書き出さない、`F_FULLFSYNC` はNode.jsに無い）。link と unlink は1つの原子的な段ではない（所有の記録とreconcileで埋める）。同じ利用者の権限のprocessは確認とunlinkの間にfileを差し替えうる。本番のdirectoryへの書き込みは NOT_AUTHORIZED（`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED = false`）、製品から到達できない。

## 22. Recoveryの不変条件（WP5）と実OSの受入
次のどれかが成り立つ間、runを `cleaned` にせず、Registryで閉じない（CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED）:
| 条件 | 判定 | 閉じない理由 |
|---|---|---|
| 子の所有が不明（起動の結果が来ない、adapterの例外） | `CHILD_STATE_UNKNOWN`・`ADAPTER_THREW` | `process_ownership_unconfirmed` |
| groupの同一性が不明 / 成員が残る | `GROUP_STATE_UNCONFIRMED` | 同上 |
| 回収が未確認 | `REAP_UNCONFIRMED` | 同上 |
| signalの権限を失った後にgroupが残る | `OPERATOR_RECOVERY_REQUIRED` のtrace → `GROUP_STATE_UNCONFIRMED` | 同上 |
| 遅れた起動が未解決 | `unresolvedOwnerships > 0` | 同上 |
| handleが未確認（release失敗・観測者の保持） | `RELEASE_FAILED`・`OBSERVER_RETAINED` | 同上 |
| VMの構成のfileが未解決（孤児・置き換え・片付けの失敗） | `ConfigWriter.recoveryRequired()` がfalse以外（例外を含む） | `config_orphan_unresolved` |
| VMの削除が未確認 | ledgerに `DELETE_VERIFIED` が無い | `recovery_required` |
- 製品の入口は常にREFUSED。合成の結果はmeasuredにならない。

Threat Model（追加）:
| 脅威 | 対策 | 残るリスク |
|---|---|---|
| 再利用されたPGIDへのsignal | 終了の観測の後はsignalを送らない、signal 0の成功を所有と見なさない | 論証はNOT_PROVEN（実OSで未確認） |
| 遅れた子の放置 | 所有の記録、権限がある間のSIGKILL、回収の確認まで未解決 | Controllerのcrashで記録が失われる |
| 二重 / 誤ったtokenのsignal | tokenの照合、各signal 1回 | 同一processの悪意あるcode（対象外） |
| 未処理の `'error'` でのcrash | 最初に付けるlistener、release後の吸収するlistener | — |
| 同じ内容のfileへの差し替え | dev / inodeの照合、消さない | 確認とunlinkの間の差し替え |
| 構成のdirectoryの置き換え | directoryのdev / inodeの照合 | 同上 |
| 公開の直後のcrash | intent・所有の記録・reconcile（同じinodeだけ採用） | fsyncの耐久性はfile system次第 |

Real OS Acceptance Matrix（全て未実行。実行には別のHuman Authorizationが要る）:
| ID | 受入 | 合成 | 実OS |
|---|---|---|---|
| ROS-01 | 起動（argv・shellなし・stdin閉・環境変数の写し・新しいgroup） | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-02 | 終了の前のgroupへのSIGTERM / SIGKILLの配送 | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-03 | 終了の観測の後にsignalを送らない（`AUTHORITY_LOST`） | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-04 | `exitCode` / `signalCode` と `'exit'` が回収と同じ段で設定される（§18の論証） | — | NOT_PROVEN |
| ROS-05 | signal 0: ESRCH / EPERM / 成功の区別 | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-06 | 子の終了の後に残るgroupの成員の検出と `recovery_required` | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-07 | 遅れた起動の回収（SIGKILL → 回収 → group → release） | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-08 | `'exit'` と `'close'` の順序、重複、起動後の `'error'`、pipeの失敗 | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-09 | 観測者の保持と遅れたrelease | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-10 | 単調時計・timerの実時間での動作 | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-11 | Config Writerの手順（実file system、一時directory） | SYNTHETICALLY_VERIFIED（一時directoryで実際のfsを使用） | 本番directoryは NOT_AUTHORIZED |
| ROS-12 | fsync / directoryのfsyncの電源断への耐久性 | — | NOT_PROVEN |
| ROS-13 | Controllerのcrashの後の子 / groupの扱い（人間の回収） | SYNTHETICALLY_VERIFIED（runが閉じないこと） | NOT_RUN |
| ROS-14 | limactlと1台のVM（§17） | — | NOT_RUN（BLOCKED） |
- ROS-11の注: 試験は実際のfile system（OSの一時directory）でwriterを動かすが、電源断・crashはsnapshotの復元とfaultの注入で模擬しただけ。

§17の残る事項は変わらない。加えて、PGID再利用の方式（§18のA〜D）の選択、所有の記録をcrashの後も残すか（durableな記録）の判断が人間に残る。

## 23. CI監査の修正（Human Decision `CHANGES_REQUIRED`、reviewed `25f2383`、Authorization `TASK_B_B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY` のまま）
- 失敗: GitHub Actions（ubuntu-latest）で `WP4 the published name must be the inode of the writer's own temporary file` が `WRITTEN` になった（期待 `FAILED`）。
- 原因: 一時fileの同一性を、fdを閉じた後に名前の `lstat` で取っていた。試験は公開の直前に一時fileを消して同じ名前で作り直す。ext4 / tmpfsは解放したinodeの番号をすぐ再利用するので、差し替えたfileが同じdev / inodeを持ち、照合を通った。macOS（APFS）は番号を再利用しないので手元では通っていた。
- 修正: 一時fileのfdを書き込みの終わりまで保持し、同一性は `fstat(fd)` で取る。fdが開いている間はinodeが解放されず、番号は他のfileに再利用されない。公開の後の名前の同一性はこのfdと比べる。intentと所有の記録にbirth timeも記録し、fdの無い比較（再起動の後のreconcile、`verify`・`removeOwned`）では dev / ino / birth を全て比べる。記録の形式は v2（dev / ino / birthの無い記録は `RECORD_MALFORMED`）。記録された同一性でない一時fileは消さない（公開の前の失敗とreconcileの両方）。証明できない公開は `ORPHAN_PUBLISHED`。
- 遅れた起動の監視（`watchUnresolved`）: timerの例外・異常な形の起動の結果で、未処理のPromise rejectionが起きていた（合成の試験で再現）。全ての非同期の経路をcatchし、`OWNERSHIP_WATCH_FAILED` を記録して未解決のまま残す。
- 残るリスク（NOT_PROVEN）: crashの後、同じ番号・同じ内容・同じbirth timeのfileは区別できない（Node.jsはinodeのgeneration番号を出さない）。birth timeを出さないfile system / kernelでは0になり、dev / inodeだけで比べる。statxが使えない環境（libuvがbirth timeにctimeを入れる）では、linkの後に値が変わり、再起動の後の照合はfail-closed（`REPLACED` / `ORPHAN_PUBLISHED`）になる。Linuxでの再実行はこの環境ではしていない（CIでの確認が要る）。

---
B2 Durable Ownership & Final Safety Closure（2026-11-05、Human Decision `B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY`、basis `55ed4e8`、移行のcommit `9144caf`）。Process Ownership Closureの監査（`ACCEPTED_WITH_CONDITIONS`）の条件への対応。code・合成の試験・文書だけ。子processの起動・signalの配送・実OSのlifecycleの試験・limactl・VM・network・本番のprivate root（ledger・ownership journal）とconfig directoryへの書き込みはしていない。

## 24. 非同期の監視の閉鎖（WP1）
- 指摘: 通常の監視で回収を確認できなかった子（`!reaped`）の後追いの監視 `void exitEvent.then(async …)` に catch が無く、timer・group の確認の例外が未処理の Promise rejection になりえた。
- 修正（CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED）: fire-and-forget の連鎖は2つだけになった（`watchUnresolved`・`observeLateExit`）。どちらも `.catch(watchFailed(ownership, record))` で終わる。失敗は `OWNERSHIP_WATCH_FAILED` を記録し、journal にも書く。record は未解決のまま残り、成功の状態へは上がらない。timer の待ちは `raceUntil` / `sleep` の finally で必ず dispose する。重複した exit は promise の1回の解決と binding の重複の無視で冪等。
- 静的な検査: `void <promise>` の全ての連鎖が `.catch(watchFailed(ownership, record))` で終わること（`boundary.test.ts`）。
- 試験: timer の例外（supervisor が返った後）、probe / release の例外、reject する exit promise、遅れた exit、異常な handle（期限の後・期限の内）、unhandledRejection が0件。

## 25. Durable Process Ownership Journal（WP2）
責務の分担:
| 物 | 責務 |
|---|---|
| Run ledger（`run-ledger.jsonl`） | VM の資源の write-ahead と状態（既存） |
| Private Run Registry（`registry.jsonl`） | run の登録・close・回収の記録、前の run の監査（既存） |
| Ownership Journal（`runs/<runId>/process-ownership.jsonl`、新規） | 子process の所有の事実。起動の前の START_INTENT から解決まで |
| `ProcessOwnershipRegistry`（メモリ） | 予約の上限と生きている監視。crash で失われる（journal が残る） |

- 形式: 正規の JSON の行、SHA-256 の連鎖。{v・seq・runId・session・recordId・attempt・event・[command]・[pid]・prev・digest}。`session` は Controller の process ごとの乱数で、前の Controller の record と混ざらない。`command` は program と引数だけ（START_INTENT だけ、環境変数は書かない）。`pid` は診断のためだけ（START_CONFIRMED、binding が報告したときだけ）で、crash の後の signal の権限ではない。
- event: START_INTENT・START_CONFIRMED・NO_CHILD_CONFIRMED・START_STATE_UNKNOWN・TERMINATION_REQUESTED・REAP_CONFIRMED・GROUP_GONE・GROUP_UNCONFIRMED・HANDLE_RELEASED・OWNERSHIP_UNCONFIRMED・OWNERSHIP_WATCH_FAILED・RESOLVED。
- 書き込み: `beginRun` が空の journal を作って fsync し、directory も fsync する（どの起動よりも前）。append は O_APPEND | O_NOFOLLOW・fsync・大きさの確認、毎回 path がまだ同じ inode で大きさが一致することを確かめる。失敗した journal は以後全ての append が false になる。
- 不変条件と実装:
| # | 不変条件 | 実装 |
|---|---|---|
| 1 | Intent の耐久化に失敗したら起動を要求しない | `ownership.log(START_INTENT)` が false → `START_REFUSED_JOURNAL_UNAVAILABLE`、`requestStart` を呼ばない |
| 2 | 起動した可能性がある記録を自動で消さない | journal は消さない・切り詰めない・置き換えない（静的に検査）。torn tail も修復しない |
| 3 | 欠損・破損・不完全な末尾は fail-closed | `ownership_journal_missing` / `_unsafe` / `_incomplete` / `_corrupt` |
| 4 | crash の後は未解決として再構成する | `replayOwnershipJournal`、`PrivateRunRegistry.unresolvedOwnership(runId)`（読み取りだけ） |
| 5 | 未解決がある間は次の run を拒否する | audit が `ownership_unresolved` を報告し、`beginRun` が拒否する |
| 6 | PID / PGID だけで自動 kill しない | crash の後の signal の経路は無い。pid は診断だけ |
| 7 | RESOLVED の自己申告だけを回収完了としない | replay は RESOLVED の前に証拠（NO_CHILD_CONFIRMED、または REAP_CONFIRMED・GROUP_GONE・HANDLE_RELEASED、watch の失敗なし）を求め、無ければ `ownership_journal_inconsistent`。別の session の RESOLVED は intent が無いので corrupt |
| 8 | 回収の完了には証拠と Human Gate が要る | `recordRecovery` は未解決の所有があれば `process_ownership_unresolved_requires_human_gate` で拒否。所有を解決する API は無い（BLOCKED、§27） |
| 9 | 同じ Run ID の不正な再利用を拒否する | registry の `run_id_reused`、journal の行の runId の不一致は `ownership_journal_run_mismatch` |
| 10 | journal と registry の矛盾は recovery required | cleaned で閉じた run の journal に未解決 → `registry_ownership_mismatch` |
- `closeRun` は journal が replay でき全て解決済みのときだけ閉じる（`process_ownership_unresolved`）。
- 製品の工場への接続: 本番の private root への書き込みが要るので実施していない（BLOCKED。`production_ownership_journal_write` と `production_private_ledger_write` は denied）。orchestrator は試験の root でだけ journal を transport に付ける（付けられなければ `ownership_journal_attach_refused` で何も起動しない）。
- crash の故障の注入（合成。実 process なし）: intent の前・intent の直後（起動は決まらない）・起動の確認の後・停止の要求の後・回収の確認の後・release の後（RESOLVED の前）、書き込みの途中（torn line）、末尾の破損、改ざん、別の run の journal、registry との不一致、再起動の後の回収の監査。
- 限界（NOT_PROVEN）: fsync の耐久性は file system 次第（macOS の fsync は drive の cache を書き出さない、`F_FULLFSYNC` は Node.js に無い）。同じ利用者の権限の process は連鎖全体を整合的に書き換えられる（連鎖は部分的な改ざんしか検出しない）。

## 26. File Identity の fail-closed（WP3）と同時の予約（WP4）
File identity（`vm-config-writer.ts`、所有の記録 v3 に `birthStatus`）:
| 状態 | 意味 | 削除の権限 |
|---|---|---|
| LIVE_FD_IDENTITY_VERIFIED | 書いた session が公開した inode の fd を保持し、`fstat(fd)` と名前の dev / ino が一致 | あり（内容も一致するとき） |
| RECORDED_IDENTITY_VERIFIED | fd なし（再起動の後）。記録の birth time が STABLE（0 でなく link で変わらない）で、dev / ino / birth が一致 | あり（内容も一致するとき） |
| BIRTH_TIME_UNAVAILABLE | birth time が 0 | なし（REPLACED / ORPHAN_PUBLISHED） |
| BIRTH_TIME_UNSTABLE | birth time が link で変わった（ctime を birth として返す環境など） | なし |
| IDENTITY_MISMATCH | inode が違う（同じ内容の置き換えを含む） | なし |
| IDENTITY_UNVERIFIABLE | 確かめられない（所有していない、stat できない） | なし |
- fd は1つの writer で最大16。`close()` で閉じると以後は記録の同一性だけで比べる。dev / ino だけでは再起動の後の所有を確定しない。
- 試験は birth time を返さない file system も `observeBirth` の seam で模擬する（同一性を弱める方向だけ）。この file system が安定した birth time を返さない場合、再起動の後の採用を期待する既存の試験3件は SKIP として報告し、その環境の fail-closed の結果は seam の試験が確かめる。Ubuntu の CI でどちらになるかは CI の結果で確かめる（NOT_PROVEN）。
- 限界（NOT_PROVEN）: crash の後に同じ番号・同じ内容・同じ birth time の file は区別できない。
- 前の CI の失敗（Linux の inode の再利用）は再発しない: 公開の前後の比較は保持した fd に対して行う（変更なし）。

同時の予約（`ProcessOwnershipRegistry`）:
- 起動の前に slot を同期的に予約する（予約と上限の判定は1つの同期の段なので、並行した supervisor でも上限を超えない）。上限 16 は解決していない全ての slot（予約中・起動中・実行中・未解決）を数える。Production Run の VM 1台の上限とは別の、process の所有の資源の上限。
- slot の状態: RESERVED・START_REQUESTED・START_CONFIRMED・NO_CHILD_CONFIRMED・OWNERSHIP_UNCONFIRMED・REAP_CONFIRMED・GROUP_GONE・RELEASE_CONFIRMED・RESOLVED。
- 開放するのは起動を要求しなかった予約（取消・intent の失敗）と、journal に RESOLVED を書けた確認済みの解決だけ。不明な slot は自動で開放しない。journal の失敗の後は解決しない（`OWNERSHIP_JOURNAL_FAILED`）。
- 試験: 3つの同時の起動を上限2で → 起動の要求は2回、1つは `START_REFUSED_UNRESOLVED_OWNERSHIP`。不明な slot は残り、次の起動を拒否する。

## 27. Recovery / Evidence の統合（WP5）と次の Human Gate の前提
次のどれかの間、run を cleaned としない・閉じない（CODE_IMPLEMENTED・SYNTHETICALLY_VERIFIED）:
| 条件 | 判定 |
|---|---|
| Ownership Watch Failed | record 未解決 → `process_ownership_unconfirmed`（orchestrator）、journal 未解決 → `process_ownership_unresolved`（registry） |
| Process State Unknown / Group Identity Unknown / Reap Unconfirmed | 既存の分類（§22）＋ journal 未解決 |
| Durable Journal Incomplete / Corrupt | `ownership_journal_incomplete` / `ownership_journal_corrupt`（close・audit・journal の open の全てで拒否） |
| Ownership Reservation Unresolved | 予約中・未解決の slot は `unresolvedOwnerships` に数える |
| Config Identity Unverifiable / Config Orphan Unresolved | writer の `recoveryRequired()` → `config_orphan_unresolved` |
- Measured Evidence: 13 の条件（`durable_ownership_journal` を追加）。この範囲では常に `NOT_VERIFIED`。製品の工場は常に REFUSED。新しい API（`unresolvedOwnership`・`attachOwnershipJournal`・`identityStatus`）は読み取りか、run の始めに1回だけで、Human Gate を迂回する経路は無い。

Real OS Acceptance Matrix（§22 の ROS-01〜14 に追加。全て未実行）:
| ID | 受入 | 合成 | 実OS |
|---|---|---|---|
| ROS-15 | 実 file system での journal の append・fsync・crash の後の replay | SYNTHETICALLY_VERIFIED（OS の一時 directory で実際の fs を使用） | 電源断の耐久性は NOT_PROVEN |
| ROS-16 | 起動の前の START_INTENT と実 process の起動の順序 | SYNTHETICALLY_VERIFIED（偽の primitive） | NOT_RUN |
| ROS-17 | Controller の実際の crash の後の未解決の所有の再構成と次の run の拒否 | SYNTHETICALLY_VERIFIED（書き込みの停止で模擬） | NOT_RUN |
| ROS-18 | birth time の安定性（APFS・ext4・tmpfs） | macOS の一時 directory で STABLE を観測。他は seam で模擬 | Linux は CI の結果待ち（NOT_PROVEN） |
| ROS-19 | 同時の起動の上限（実の非同期の起動） | SYNTHETICALLY_VERIFIED | NOT_RUN |
| ROS-14 | limactl と1台のVM | — | 対象外（NOT_RUN、BLOCKED） |

次の限定 OS Process Lifecycle 検証（ROS-01〜13・15〜19。limactl / VM は対象外）の前提（全て未充足、人間の判断が要る）:
1. Human Authorization: 新しい scope（例 `TASK_B_B2_LIMITED_OS_PROCESS_LIFECYCLE_ONLY`）、`child_process_spawn`・`os_process_binding_execution`・`actual_process_signal_delivery`・`actual_os_process_lifecycle_testing` の限定した許可。他の denied は維持。
2. Durable Ownership の完全性: 試験の private root でだけ journal を書く。各起動の前に START_INTENT が durable であること、未解決の所有があれば停止。
3. Signal Safety: 終了の観測の前だけ group へ signal（§18）。自分が起動した子の group 以外へは送らない。
4. 固定の無害な command: 例 `/usr/bin/true`・`/bin/sleep <n>`・`/bin/sh -c 'sleep n & sleep m'`（group の残存の確認用、shell は binding が拒否するので専用の固定の実行物が要るか人間が決める）。引数は固定、network・file の書き込みなし。
5. Isolation Boundary: 専用の一時 directory、最小の環境変数、repository と home の外。
6. Cleanup 条件: 全ての record が RESOLVED、journal が replay でき、group が ESRCH。満たさなければ人間の回収。
7. Emergency Stop: 1つでも `OWNERSHIP_WATCH_FAILED`・`OPERATOR_RECOVERY_REQUIRED`・journal の失敗が出たら以後の起動を止め、人間が確認する。
8. Recovery 手順: crash の後の `unresolvedOwnership` の確認、人間による process の確認（ps で開始時刻・コマンドを照合）、所有を解決する human-gated な API の設計（未実装）。
9. Evidence の記録: 正確な command・終了 code・環境（OS・Node.js・file system）・対象の範囲、生の log と秘密は大量に出さない。合成の Evidence と混ぜない。

## 28. 限定 OS Process Lifecycle 検証の Harness（準備のみ、Authorization `TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY`）
- §27 の前提 1〜9 に対応する Test専用の Harness を `b2-limited-os-harness.md` に設計し、`packages/runner-controller/test/os-lifecycle-harness/` に実装した。この文書の Supervisor・Journal・Registry をそのまま使い、src は変えていない。
- §27 の前提 4（固定の無害な command）: `/usr/bin/true` と `/usr/bin/sleep`（固定の引数、shell なし）に決めた。`/bin/sh -c ...` は使わない。そのため ROS-06（group の成員の残存）と ROS-02 の SIGKILL 部分は、この Allowlist では実OSで証明できない（`NOT_PROVEN`、追加の固定の実行物は人間の判断）。
- ROS-01〜19 の扱いと Scenario HS-01〜08 は `b2-limited-os-harness.md` §6。全て合成だけで、実OSの列は `NOT_RUN` のまま。実行用 Entry は常に `REFUSED`。
- 次の実行の判断に要る事項は `b2-limited-os-authorization-proposal.md`。
