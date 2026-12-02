# B2 Real Execution — 1-VM Smoke Plan（計画。実行の承認ではない）

- Date: 2026-11-05（B2 Pre-Smoke Hardening、B2 Async Boundary Hardening、B2 OS Binding Safety Closureで更新）
- 状態: `PLAN_ONLY`。現在のAuthorization `TASK_B_B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY`（Human Decision `B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED`）では、このSmokeは実行しない（`one_vm_smoke_execution` はdenied）。全ての実機の受入は `NOT_RUN`。
- 範囲: 最初の実機の検証は94 VMのFull Runではなく、**VM 1台だけ**。FRESH_VM_PER_TRIAL・並列度1・Lima 2.2.1＋VZ・B1の構成（Required limitation `outer_host_loopback_block_not_available_on_lima_2_2_1`）を変えない。
- 範囲外: Guest AgentとNode.jsのguest内の実行は未実装（B2-P2）。実行単位・target・engagementも範囲外。これらの受入は `NOT_RUN` のまま。
- Kiroはこの計画を実行しない。§7のRunbookは人間が別の承認の後に使うためのもので、この範囲では一度も実行していない。

## 1. 実行の前に要るもの（Human Gate Requirements）
次の全てを、それぞれ独立したreviewで満たすまで、Smokeは実行できない。どれもKiroは作らず、承認もしない。
1. **Human Decisionとscopeの移行**: 新しいHuman Decisionと、`prep-policy.json` のscope `TASK_B_B2_REAL_SMOKE_1VM_ONLY`（`one_vm_smoke_execution` をallowed）への移行（独立したcommitとreview）。
2. **信頼の起点の公開**: 人間が自分で生成したEd25519の鍵の公開鍵（SPKI DER、base64）・keyId・有効期間を `TRUSTED_HUMAN_AUTHORIZATION_KEYS`（`src/human-authorization.ts`）に加える変更。秘密鍵はrepository・開発ワークスペース・Kiroに渡さない。失効の一覧（`REVOKED_DECISION_IDS`・`REVOKED_KEY_IDS`）も同じreviewで決める。
3. **信頼できる時計**: 認可の有効期間を測る時計の方式（例: 人間が検証の時点で与える時刻を署名つきで渡すか、OSの時計を信頼の前提として受け入れるか）の決定と `TRUSTED_WALL_CLOCK_AVAILABLE` の変更。現在のControllerは単調時計しか使わない。
4. **実行の有効化**: `REAL_EXECUTION_ENABLED`（`src/execution-gate.ts`）と `LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED`（`src/lima-backend.ts`）を同じreviewで有効にする変更。
5. **OSのprocess binding（P0 Blocker）**: B2 OS Binding Safety Closureで、binding・単調時計・timer・config writerをsource onlyで実装した（`b2-async-execution-boundary.md` §15〜§16）。残るのは、実OSでの検証（`NOT_RUN`）、製品のcapabilityの工場への接続、承認済みadapter / primitiveの登録（どれも `NOT_AUTHORIZED`）。以下は以前の記述: 連鎖の非同期化は済んだ（B2 Async Boundary Hardening、`b2-async-execution-boundary.md`）。残るのは `AsyncProcessPrimitive`・`ExecutionTimer`・単調時計・VMの構成のwriterのOSの実装と、承認済みのadapter / primitiveの集合への登録（`productionExecutionCapabilities` の中だけ）。契約と受入は `b2-async-execution-boundary.md` §6。この範囲では `os_process_binding_implementation` はdenied。現在のsrcには子processのAPIもtimerも無い。
6. **製品のprivate data root**: repository外、owner-only（0700）、symlinkなしのdirectoryの決定と、`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`・`run-registry.ts` / `private-ledger-store.ts` のroot判定の変更。
7. **最小の環境変数でのlimactlの動作**（LIMA_HOME・HOME・固定のPATH・LANG=C）の確認（未検証）。
8. **署名つきの認可**: 監査済みのcommit SHAと、そのcommitの `packages/runner-controller` のcode digest（`computeCodeDigest`）・private data root・Run Budget・nonce（128 bitの乱数、16進32文字）・有効期間を含むpayloadに、人間が署名したenvelope。

## 2. 実行の入口（`executeOneVmSmokeAsync`、実装済み・常にREFUSED）
同期の入口 `executeOneVmSmoke` は退役し、何も読まずに `SYNC_PATH_RETIRED` を返す。実機は非同期の入口だけを使う。製品の入口はdataだけを受け取り（adapter・host check・config writer・時計・live policyは受け取らない）、live policyはrepositoryの `prep-policy.json` から自分で読む。
固定の順序（`b2-async-execution-boundary.md` §3）。どれかが拒否すれば、その後は何もしない。下の表は同期の版の段階で、非同期の版では RECOVERY_AUDIT と TRUSTED_ADAPTER が加わる。
| 段階 | 内容 | 拒否のrule（例） |
|---|---|---|
| CONTEXT | HEAD（`.git` を読むだけ）とcode digestのsnapshot | `git_*`・`code_*` |
| AUTHORIZATION | 署名・信頼の起点・時計・失効・結び付け。private data rootにはまだ触れない | `trust_anchor_absent`・`trusted_clock_absent`・`signature_invalid`・`audited_commit_mismatch` ほか |
| REGISTRY | Run Registryの排他lock、nonceのreplayの再検査 | `registry_locked`・`authorization_replayed` |
| GATE_BEFORE_TRANSPORT | 実行の有効化、live policy、runtime pin、Registryの監査、Admission、VM 1台 | `real_execution_not_enabled`・`registry_recovery_required`・`admission_not_admitted` ほか |
| CONTEXT_CHANGED | snapshotの取り直し | `execution_context_changed` |
| RUN_REGISTRATION | directoryを作る前にrunを登録 | `run_id_reused`・`authorization_replayed` |
| TRANSPORT・PREFLIGHT | AUTHORIZEDの判定からtransport、Lima backend、host preflight（RUN） | `real_transport_not_authorized`・`lima_version_not_2_2_1` ほか |
| GATE_BEFORE_RUN | preflightの通過を含めて再判定、snapshotの再確認 | `host_preflight_not_passed`・`registry_not_held` |
| 実行 | `OneVmCap` と再確認つきのbackendでController（作成・準備・targetの前に文脈とlockを再確認。削除は常に許す） | Controllerの結果 |
| 実行の後 | 観測（classの導出）、runを閉じる（最終状態とledger digest）、snapshot、binding | `NOT_BOUND`（`head_changed_during_run`・`code_changed_during_run` ほか） |
- 製品の入口は、信頼の起点と信頼できる時計が無いので、常にAUTHORIZATIONで `trust_anchor_absent`＋`trusted_clock_absent` になる（試験で確認）。その先でも、製品のcapabilityの工場（`os_process_binding_not_implemented` ほか）と承認済みadapterの空の集合が拒否する。
- Measured Evidenceは、`b2-async-execution-boundary.md` §8の11の条件が全て揃ったときだけ。`REAL_GATED` だけではmeasuredにしない。

## 3. 手順（将来、承認の後だけ）
§7のRunbookのとおり。旧い手順（呼び出し側が以前のrunの一覧を渡すsession）は、Run Registryに置き換えた。

## 4. 受入（実機は全て `NOT_RUN`）
| ID | 受入 | 実機 | 合成（偽のprocess adapter） |
|---|---|---|---|
| SMOKE-01 | `limactl --version` = 2.2.1（argvだけ、固定の環境変数） | NOT_RUN | PASS |
| SMOKE-02 | VM 1台をB1の構成から作成・起動 | NOT_RUN | PASS |
| SMOKE-03 | 一覧のinstanceが12項目の構成検査を通る（mount・forward・network追加なし） | NOT_RUN | PASS |
| SMOKE-04 | write-ahead: 作成の前にintent、削除の前にrequest、replayの検証 | NOT_RUN | PASS |
| SMOKE-05 | 削除（exit 0）と不在の確認、`cleaned` | NOT_RUN | PASS |
| SMOKE-06 | 作成されたVMは1台だけ（ledgerから導く） | NOT_RUN | PASS |
| SMOKE-07 | 全てのcommandがtransportに受理された（`COMMAND_REJECTED` なし） | NOT_RUN | PASS |
| SMOKE-08 | crash / recoveryの前提: ledgerがreplayでき、報告のdigestと一致し、終了後の回収の判断が `NONE` | NOT_RUN | PASS |
| SMOKE-09 | Guest AgentとNode.jsのguest内の実行 | NOT_RUN | NOT_RUN（未実装） |
- 合成の列は `test/smoke-one-vm.test.ts`・`test/execution-orchestrator.test.ts` の結果で、`evidenceClass = synthetic`。実機のEvidenceではない。
- classは呼び出し側が宣言しない。`observeSmokeRun` がtransportの登録簿から導き（REAL_GATED → measured、試験のtransport → synthetic、その他 → unverified）、発行していない観測は全て `NOT_VERIFIED`。

## 5. Known Limitations
- 合成のE2Eの成功は、人間が承認したことの証明でも、実機で動くことの証明でもない。
- 試験の鍵（`TEST_ANCHOR`）の検証は、製品のgateに受け付けられない。製品の検証の成功は、この範囲では一度も起きていない。
- 残るTOCTOU: 読み込み済みのmoduleは読み直さない。process開始から最初のsnapshotまでの変更は、署名つきの監査済みcode digestとの比較でだけ検出する。digestは `packages/runner-controller` の `src/` と `package.json` だけで、Task Aのpackageや `node_modules` は含まない。
- lockの所有processの生存は確認しない（PIDの再利用、process開始時刻の未記録）。lockは運用者がtokenで外すだけ。生存の確認（pid＋開始時刻＋boot session）は設計だけ。
- OSのprocess binding・timer・単調時計・VMの構成のwriterが無い（§1の5）。`SupervisedAsyncProcessAdapter` はprimitiveが無ければ何も起動できない。
- 非同期の監視は偽のprimitiveと仮想の時計でだけ確かめた。OSのsignalの配送・process group・zombieの回収は `NOT_RUN`。
- 回収を確認できない子processがあると、そのrunの削除は確認されない（`recovery_required`）。人間の確認が要る。
- 削除の成功の後・`DELETE_VERIFIED` の記録の前のcrashは `recovery_required` に残り、人間の確認が要る。
- 外側のVMのhost loopbackの遮断はLima 2.2.1で使えない（Required limitation）。

- B2 OS Binding Safety Closure: 公開の製品入口（`startRunAsync`・`recoverRun`・`recoverRunAsync`）はpermitが要り、直接は呼べない。製品の回収の入口（回収のpermitを発行するorchestrator）は未実装なので、§7の8の回収は今は製品のAPIで行えない（P1）。子の存在が未確認のrunは閉じられず、`recovery_required` のまま。
- 実機Smokeの前に残る事項の一覧: `b2-async-execution-boundary.md` §17。
- B2 Durable Ownership: 各起動の前に START_INTENT を run の ownership journal に fsync する（失敗したら起動しない）。Controller の crash の後は Registry が未解決の所有を再構成し、次の run を拒否する。所有を解決する human-gated な API と本番の root への書き込みは未承認（BLOCKED）。限定 OS Process Lifecycle 検証の前提は `b2-async-execution-boundary.md` §27。
- B2 Process Ownership Closure: 子の終了の後はgroupへsignalを送らない。groupの成員が残る（または番号が再利用された）と区別できないので、残るgroupは人間の回収（`recovery_required`）。遅れた起動・観測者の保持・構成のfileの孤児 / 置き換えもrunを閉じない（`config_orphan_unresolved`）。実OSの受入の表は `b2-async-execution-boundary.md` §22（ROS-01〜14、全て NOT_RUN / NOT_PROVEN）。所有の記録はControllerのprocessの中だけで、crashで失われる。

## 6. Human Gate Requirements（まとめ）
| 要件 | 状態 | 誰が |
|---|---|---|
| Human Decisionとscope `TASK_B_B2_REAL_SMOKE_1VM_ONLY` | 未 | 人間 |
| 信頼の起点（公開鍵・keyId・有効期間）と失効の一覧 | 未（空） | 人間（鍵は人間が作る） |
| 信頼できる時計の方式 | 未決定 | 人間 |
| `REAL_EXECUTION_ENABLED`・`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED` | false | 人間のreview |
| 連鎖の非同期化 | 済（code、SYNTHETICALLY_VERIFIED） | — |
| OSのprocess binding・timer・単調時計・VMの構成のwriter | source only実装済み。実OSの検証は NOT_RUN、製品の工場への接続と登録は NOT_AUTHORIZED（P0） | 人間の承認の後に検証とreview |
| 製品の回収の入口 | 未実装（P1） | 人間の承認の後に実装 |
| PGID再利用の方式（`b2-async-execution-boundary.md` §18のA〜D）と所有の記録をcrashの後も残すか | A（終了前だけsignal）をcode実装済み。他は未決定 | 人間 |
| 実OSの受入 ROS-01〜14 | NOT_RUN / NOT_PROVEN | 人間の承認の後に実行 |
| 実OSの受入 ROS-15〜19（journal・crash の後の再構成・birth time・同時の予約） | NOT_RUN / NOT_PROVEN | 人間の承認の後に実行 |
| 未解決の所有を解決する human-gated な API | 未設計 | 人間 |
| 製品のprivate data root | 未決定 | 人間 |
| 署名つきの認可（監査済みSHA・code digest・nonce） | 未 | 人間 |

## 7. Runbook（人間用。この範囲では実行していない）
1. 監査済みのcommitをcheckoutし、作業treeに変更が無いことを確かめる（`git status` が空）。HEAD = 監査済みSHA。
2. `computeCodeDigest('<repo>/packages/runner-controller')` の値を記録する（読むだけの関数）。
3. 署名用の鍵は、開発ワークスペースの外で人間が管理する。payload（§1の8）を作り、`authorizationSigningBytes(payload)` のbytesにEd25519で署名して、envelopeを作る。
4. private data rootが存在し、owner-only（0700）で、repositoryの外にあることを確かめる。`registry.lock` が無いこと。
5. `executeOneVmSmokeAsync(request)` を1回だけ呼ぶ（requestはdataだけ。adapterは承認されたOSのbindingの上の `SupervisedAsyncProcessAdapter` を、製品のcapabilityの工場が内部で作る）。
6. 結果を確かめる: `result = RUN_FINISHED`、`run.finalState = cleaned`、`closed.finalState = cleaned`、`binding.status = BOUND`（`evidenceClass = measured`）、`measured.status = ELIGIBLE`、`smoke.results` のSMOKE-01〜08。
7. `REFUSED` のとき: `stage` と `rules` を記録し、何も直さずに止まる（条件を緩めない）。
8. 例外・中断のとき: lockを自動で外さない。別のsessionが無いことを確かめ、`registry.lock` のtokenで `breakStaleRegistryLock`、run ledgerのlockのtokenで `breakStaleLedgerLock`。`openRunForRecovery` → `recoverRun` → `recordRecovery`。`recovery_required` のrunがある間は次のrunを始めない。`limactl list` でVMが残っていないことを人間が確かめる。
9. 記録: 正確なcommand・終了code・環境・対象の範囲を記録する。生のlogや秘密の値は大量に出力しない。実機の結果だけを `measured` にし、合成の結果と混ぜない。
