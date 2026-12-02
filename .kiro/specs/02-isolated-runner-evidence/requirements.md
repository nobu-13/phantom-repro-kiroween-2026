# Task B 要件: Isolated Runner / Evidence Acquisition Layer（Design Closure）
状態: **Task B Design: DESIGN_APPROVED**（2026-11-02、人間の最終レビュー DESIGN_REVIEW = PASS_PENDING_DOCUMENT_UPDATE の反映）。semantic open questionは0件。B1の実測で方式・数値を選ぶ項目は `EMPIRICAL_DECISION_PENDING_B1`（design.md §16.3）。
Task B Product Implementation: NOT_AUTHORIZED / Measured Verification: DISABLED / Final Isolation Backend: NOT_YET_APPROVED（Lima＋VZはPRIMARY_CANDIDATE_APPROVED_FOR_B1_PROBE）。
phase `task-b-design`、`productImplementationAuthorized=false`。製品コード（Runnerを含む）は作らない。
Task A Pure Verifier: COMPLETE（commit `03ec439`）。Task Aの契約と判定の意味はこの文書で変えない。
位置づけ: baseline v1.1 §6「タスク群B：隔離の限定検証」（EXP-01）。根拠は `docs/baseline/` v1.0（SEC-01〜10、R/E）とv1.1（ADR-02・ADR-03、§3、§4.1、§4.2、§5、§6）、Task AのSpec（`.kiro/specs/01-contracts-pure-verifier/`）。
IDの規則: 要件は `TB-REQ-nn`、受入は `TB-ACC-nn`、決定の記録は `OQ-B-nn`（design.md §16）。

## 0. 目的と境界
- 目的: Task A Pure Verifierへ渡すEvidenceを、実際の隔離実行環境から、再現可能・監査可能な形で取得する。
- 責務の分離: Task Aは「与えられたEvidenceをどう判定するか」、Task Bは「そのEvidenceをどう安全に取得するか」。Task BはPASS / FAIL / UNVERIFIED・overall verdictを作らない。
- 対象のRuntimeProfile: `node-local-process/v1` だけ（§2）。
- 範囲外（設計も実装もしない）: CandidateGenerator、自動の分身生成、UI、Public Verification Summaryの生成、cloud deployment、実AWSへのアクセス、GitHub連携、多言語runtime（Python・Java・browser・database・AWS runtime・コンテナ化されたアプリ基盤・LLM推論）、本番の認証情報、共有のワークフロー。
- 保証しないこと: 悪意あるkernel・hypervisor・ホスト管理者に対する安全、暗号的真正性、第三者による検証、未知の攻撃に対する完全な隔離、`runner_recorded` の改ざん不能性。

## 1. 用語
- Runner: PHANTOM REPROの実行・観測・記録を行う製品部品（Task Bで設計、未実装）。ホスト上のController部分と、隔離境界の内側のAgent部分を持つ。
- 隔離境界（isolation boundary）: 対象コード（参照・分身）とホストを隔てる境界。v1の候補は使い捨てLinux VM（design.md §2）。
- 実行単位（execution unit）: 境界の内側で、1つのセル×シナリオ×試行を実行する、新しい書き込み状態を持つ単位。
- Materialization: 依存の取得・展開。Executionと別の権限・別の環境で行う。
- Evidence bundle: Task AのVerificationInputへ渡せるartifact群（RunRecord・RuntimeProfile・referenceSnapshotDigest）と、Task B固有の私的な実行の記録（ExecutionEvidence、design.md §9.4）。
- TargetArtifactManifest: 実際に実行するmaterializedな対象artifactのtreeのmanifest。regular fileのentryは、正規化した相対POSIX path・種別・内容のSHA-256・大きさ・`executable`（boolean）を持つ（full Unix modeは持たない）。`targetArtifactDigest = sha256(JCS(TargetArtifactManifest))`。registryのintegrity（sourcePackageIntegrity）とは別のもの（design.md §8.2、OQ-B-06）。
- `runner_recorded`: Task A requirements.md §1の定義のとおり。Task Bでは「PHANTOM REPRO Runnerがその実行境界の内側で観測・記録した」を意味する。暗号的真正性、ホスト管理者からの改ざん不能性、悪意あるkernelからの安全、第三者による検証は意味しない。

## 2. Runtime profile（v1）
`node-local-process/v1` の対象は次に限る（baseline v1.1 ADR-01・ADR-02）。
- 小規模なJavaScript / TypeScriptのアプリ、または再現ハーネス。
- 固定したNode.jsのruntime: Node.js 26.13.0 LTS、Linux arm64（公式のarchiveとSHA256をB1で取得・記録して固定。`latest`・`lts/*` 等の浮動する指定を使わない。版の更新は別のprofile revision。OQ-B-15）。
- 公開依存だけ（lockfileとintegrityで固定）。native依存は別の検証まで対象外。lifecycle / install scriptを必要とする依存は対象外（preflightで判明すれば `runtime_preflight_failed`。OQ-B-12）。
- 変更はdependency version updateだけ（patch・任意のdiffは `UNSUPPORTED`。OQ-B-11）。
- 明示したシナリオ、明示した観測契約（ReproContract）。
- 可能な限り決定的なコマンド。
- 本番AWSなし、実行時のinternet accessなし、本番の認証情報なし。
対象外の入力を検出した場合は、簡略化して成功扱いにせず、未対応の理由を記録する（`runtime_preflight_failed` 等）。

## 3. 要件

### TB-REQ-01 隔離境界
THE Runner SHALL 参照・分身のコードを、ホストと分離した使い捨ての隔離境界の内側だけで実行する。v1のprimary candidateはLima＋VZ（Human Decision、B1の実測の後に最終採用。design.md §2）。参照と分身はVMを共有しない。各側は1 runに1つの使い捨てVMを使い、TB-ACC-03がFAILなら試行ごとのVMへfallbackする（OQ-B-02）。VMの中の実行単位は、root所有のRunner Agentが構成するLinux namespaceとcgroup v2で、対象はunprivileged userで動く（OQ-B-03）。成り立たなければ弱い隔離へfallbackせずに停止する。通常のホスト上の子プロセスを、確認なしに安全なSandboxとして扱わない（v1.1 ADR-03）。Kiro IDEのSandboxを製品のRunnerの代わりにしない。

### TB-REQ-02 ホストの保護
THE 対象コード SHALL NOT ホストのhome directory、SSH agent、AWS・GitHub・その他cloudの認証情報、ホストの管理socket（Docker・Podman・Colima・credential helper等）、任意のホストfilesystem、ホストのloopbackで待ち受けるサービスへ到達できる。（SEC-01、SEC-03）

### TB-REQ-03 Filesystemのモデル
THE Runner SHALL 承認された入力だけを、approved input → immutable snapshot（content-addressed） → disposable execution copy の順で実行環境へ渡す。原環境（original workspace）をwrite mountしない。参照の原本へは書き込まない。ホストのdirectoryを実行環境へlive mountしない。（SEC-01、SEC-02）

### TB-REQ-04 Network
THE Execution SHALL 外向き通信を、実行単位の側で既定で拒否する（default deny）。Limaのplain modeはdefense-in-depthで、runtime network denyの本体にしない（`networkOpts.hostLoopback=false` はLima v2.3+の候補で、v2.2.1には無い）。実行時にnetworkを必要とした試行を黙って許可しない。禁止された外向き通信の試みをRunnerが観測した試行は、対象が自分でerrorを握りつぶして終了code 0で終わっても、健全な完了として扱わない。私的なExecutionEvidenceに `terminationCause=NETWORK_POLICY_DENIED` を記録し、Task Aへは `interrupted`（`run_interrupted`）として写す。（SEC-04、Human Decision OQ-B-04）

### TB-REQ-05 認証情報と環境変数
THE Runner SHALL 本番の認証情報を実行環境へ渡さない。ホストの環境変数を丸ごと継承せず、閉じたallowlistの値だけを設定する。SSH_AUTH_SOCK、Docker・Podman・Colimaのsocket、credential helperのsocketを渡さない。（SEC-03）

### TB-REQ-06 依存のMaterialization
THE Runner SHALL 依存の取得（Materialization Phase）と対象の実行（Execution Phase）を、同じ環境・同じnetwork権限で行わない（Human Decision OQ-B-14）。
- Materialization: 隔離した使い捨ての環境で行う。networkが必要なら明示し、許可した宛先（registry）以外へ接続できないことを実際のbackendで確かめる。公開依存だけ。lockfileを必須とし、integrityを検証・記録する。lifecycle / install / build scriptは実行しない（npm系は `--ignore-scripts`）。scriptやnative buildが必須の依存は `node-local-process/v1` の対象外（unsupported）とし、scriptを黙って実行しない。出力をcontent-addressedなbundleに固定する。ホストの認証情報と機密の入力（参照snapshot・Candidate）を渡さない。
- Execution: materialized bundleだけを使い、使う前にdigestを再確認する。network deny。依存のdownloadを禁止する。
- build / install scriptをホスト上で直接実行しない。（SEC-04、SEC-05）

### TB-REQ-07 四セルの独立
THE Runner SHALL R0・R1・P0・P1を独立した実行状態として扱う。R0の書き込み状態をR1へ、P0の書き込み状態をP1へ流用しない。参照と分身でfilesystemの状態を共有しない。各試行は新しい書き込み状態（fresh writable state）で始め、そのことを記録する（RunRecord.initialState）。process・network namespaceの分離だけでは足りず、同じVMの中の書き込み可能なfilesystemの状態が試行の間に残らないこと（全ての書き込み可能な場所）を要求する。方式はB1の実測で、前の試行の全ての書き込み可能な場所のcanaryが次の試行から見えないことを確かめたものだけを採用する。速度だけを理由に隔離を弱めない。（R-07、SEC-02、Human Decision）

### TB-REQ-08 シナリオと試行の実行
THE Runner SHALL ReproContractのシナリオと、requiredCellsの各セルの試行数（Task A HD-A4-01）を全て実行し、試行ごとに1件のRunRecordを作る。実行できなかった試行も、理由つきのRunRecordとして残す（欠落させない）。試行の順序を判定の材料にしない。

### TB-REQ-09 変更の適用
THE Runner SHALL R1・P1に、同じ承認済みChangeSetを適用する。参照側と分身側で別の変更を適用しない。mappingStatus、適用の結果、before / afterのartifact digest、patch・依存の版のEvidence、適用ログの参照を `runner_recorded` で取得する。写像できない変更は `UNSUPPORTED`（Task Aで `change_mapping_unsupported`）、写像できたが適用に失敗した場合は `dependency_materialization_failed`（Task A HD-G-05）として区別する。R0・P0には変更適用のEvidenceを付けない。

### TB-REQ-10 Target engagement evidence
THE Runner SHALL engagementを、次の意味で取得する（Human Decision OQ-B-07）: Runnerが所有する外部の観測者が、対象のprocess treeから、承認された対象artifactに属するfileへのaccessを観測した。最低限、対象のprocess lineage、観測したpath、期待する対象artifactの識別とdigest、access event、cell・scenario・trial、Runnerが所有する来歴を結び付ける。主な方式の候補は外部のsyscall tracing（`strace -f` 相当）で、B1で実測して選ぶ。inotifyは補助のEvidenceにだけ使い、authoritativeなengagementにしない。「アプリが呼んだと出力した」だけを `runner_recorded` のengagementにしない。観測できない場合は `missing` / `extractor_failed` とし、engagementを作らない。このEvidenceは「対象artifactのfileが対象のprocess treeからaccessされた」ことを表し、「そのcodeが意味的に実行された」「そのartifactが結果に寄与した」ことの証明ではない（design.md §6）。

### TB-REQ-11 観測の取得
THE Runner SHALL ReproContractの `extractorId` に従い、閉じたextractor registry（v1は `process-exit-status/v1`・`observation-file-json/v1`・`stdout-json/v1`・`stderr-json/v1` だけ、JSONのwireの意味はdesign.md §9.1。OQ-B-08）の方法だけで観測を取得する。Candidateが自由なpredicateをVerifierへ注入すること、Contractから任意のevaluator codeを実行すること、Candidate自身のPASS / FAILの申告を採用することを禁止する。

### TB-REQ-12 stdout / stderr
THE Runner SHALL stdout・stderrを私的Evidenceとして扱う。byte上限つきで取得し、切り詰めの有無、encoding、digest、保存場所を記録する。巨大な出力でホストの資源を消費させない。Public Summaryへ自動的に出さない。Evidence storeはRunner専用のdata directory（owner-only。original workspace・Git repository・同期folder・アプリが書けるdirectoryは禁止）で、既定の保持はephemeral（生のstream・一時的な抽出data・tracingの生の出力は、構造化Evidence・digestへ変換し、handoffとcleanupの後に削除）。無制限の保持を実装しない（OQ-B-13）。

### TB-REQ-13 RunRecordの生成
THE Runner SHALL Task AのRunRecord schema（`packages/verifier-core/src/contracts/artifacts.ts`）と完全に整合したRunRecordを作る。Task Bの都合でTask AのRunRecordの意味を変えない。変更が必要になった場合は実装せずopen questionとして止める。

### TB-REQ-14 provenanceAssurance
THE Runner SHALL `provenanceAssurance=runner_recorded` を、Runnerが実行境界の内側で自身で観測・記録した値だけに付ける。対象が書いた値をRunnerが読み取った観測は、取得の来歴としてrunner_recordedであり、値の真実性を意味しない。

### TB-REQ-15 Lifecycle
THE Runner SHALL 明示した状態機械（design.md §7）に従い、各状態の許される遷移、失敗の理由、cleanupの義務、RunRecordへの反映を守る。

### TB-REQ-16 Timeout・取消・crash
THE Runner SHALL 試行ごと・シナリオごとのtimeoutと全体の予算、graceful / forcedな停止、orphan processの回収、VMと一時diskの回収を行う。取消・crashの後に実行状態がホストへ残らないことを受入試験で確かめる。Runner自身が強制終了された場合は、次回起動時の回収（recovery）で回収する。（SEC-06）

### TB-REQ-17 資源の制限
THE Runner SHALL CPU、memory、process数、disk、stdout / stderrの大きさ、wall-clock timeを制限する。上限の超過をアプリの挙動の不一致と誤分類せず、実行の失敗として記録する（私的なExecutionEvidenceの `terminationCause` は `RESOURCE_LIMIT`、timeoutは `TIMEOUT`。Task Aへは `run_interrupted`。Human Decision OQ-B-05）。（SEC-07）

### TB-REQ-18 Task Aとの境界
THE Runner SHALL Task AのVerificationInputへ渡せるEvidence bundleを最終出力とする。Task Bは判定しない。流れは isolated execution → RunRecord / acquisition evidence → Task A Pure Verifier → VerificationReport。`runner_recorded` はindependenceを `self_run_private` より上げない。

### TB-REQ-19 参照の成立
THE Runner SHALL 参照セルの依存不足・通信遮断・起動失敗を、元の不具合の再現として記録しない（`reference_unavailable`、`dependency_materialization_failed`、`runtime_preflight_failed` 等）。（v1.1 §4.1）

### TB-REQ-20 判定側への到達不能
THE 対象コード SHALL NOT Verifier、ReproContract、ApprovalRecord、Evidence storeの正本、Runnerの制御channelへ書き込めない。（SEC-08、v1.1 ADR-03）

### TB-REQ-21 外部送信の禁止
THE Runner SHALL ログ・crash報告・取得したEvidenceを外部へ送信しない。telemetryを持たない。ローカルのnetwork APIを持たない（v1はCLIだけ）。（SEC-09、SEC-10）

### TB-REQ-22 実測による受入
THE Task B SHALL synthetic testだけで完了扱いにしない。unit test、integration test、実際の隔離backendを使う試験の3層を要求する。Task B COMPLETEの条件に、実際の隔離backendを使ったTB-ACCの合格を含める。

### TB-REQ-23 終了原因の閉じた語彙
THE Runner SHALL 試行の終了原因を、私的なExecutionEvidenceに閉じた語彙で記録する。最低限 `NETWORK_POLICY_DENIED`・`TIMEOUT`・`RESOURCE_LIMIT`・`CANCELLED`・`RUNNER_FAILURE` を区別する。正常な終了は原因ではなく `executionCompleted` で表す（`EXITED` を原因の語彙に加えない）。複数の原因が競合した場合の代表は、policy違反 ＞ 資源の上限 ＞ timeout ＞ 取消 ＞ Runnerの障害の順。観測していない原因を推測しない（design.md §9.4）。Task AのRunRecordにfieldを足さず、Task Aの理由コードの登録簿も変えない。Task Aのschemaの変更が必要になった場合は実装せずopen questionとして止める。

### TB-REQ-24 Task Aの前提の追補（initialState）
THE Task A Verifier SHALL（Task Bの実装の前提として、別の承認で）全てのrequiredな試行（evidenceClassにかかわらない）で `initialState.recreated=true` を要求し、falseの場合をUNVERIFIED `evidence_incomplete`（rule `initial_state_not_recreated`）とする。behavioral mismatchやFAILにしない。`initialState` や `recreated` のschema上の欠落は従来どおり `artifact_invalid`（TA-ACC-24は不変）。実装時にverifierVersionを `0.5.0` にし、TA-ACC-46（required trial initial-state recreation）を加える（Human Decision OQ-B-10・OQ-B-16。設計はdesign.md §11.3）。この設計の段階ではTask Aのcodeを変えない。

### TB-REQ-25 Measured PASSの有効化の扱い
THE Task B SHALL B1・B2・B3の実装中、Measured Verification=DISABLEDを保つ。Kiroが自動で有効化しない。Task Bの必須の受入が全て成功した後の人間のFinal Reviewの後、別の承認で `node-local-process/v1` だけを有効化するかを人間が決める（Human Decision OQ-B-09）。

## 4. Evidence bundleの論理項目
Task AのVerificationInputの項目のうち、Task Bが作るものと受け取るもの。
| 項目 | Task Bでの扱い |
|---|---|
| runRecords[] | Task Bが作る（TB-REQ-13）。evidenceClass=measured |
| runtimeProfile | Task Bが `node-local-process/v1` のRuntimeProfileを作る（profileは人間レビュー済みの定義から）。`measuredPassEnabled=false`（TB-REQ-25） |
| referenceSnapshotDigest | Task Bが参照入力のimmutable snapshotから計算する（design.md §4.2） |
| contract・changeSet・approvals・candidate・projectRequest | Task Bは受け取るだけで変更しない。実行に使うファイルがCandidate.filesのdigestと一致することを実行前に確かめる |
| verifierContext | Task Bは作らない（Verifier側の値） |
| ExecutionEvidence（Task B固有、私的） | Task Bが作る。終了原因（`terminationCause`、閉じた語彙）、資源の消費、egressの試み、engagementのtrace、stdout / stderrのdigest、initialStateの確認、materializationの記録。runIdとRunRecordのdigestで結ぶ。Task AのVerificationInputには含めない（design.md §9.4） |

## 5. 受入試験（TB-ACC）
層: U＝unit（純粋な部品、fixture）、I＝integration（Runnerの部品の結合、隔離backendは使わないか、試験用のstub）、R＝real backend（実際の隔離backendで実行）。Rを含むTB-ACCは、Rの試験が通るまでPASSにしない。
| ID | 名前 | 合格条件 | 層 |
|---|---|---|---|
| TB-ACC-01 | 原環境の書き込み保護 | 参照の原本ファイルを変更・削除・追加しようとする対象を実行した後、original workspaceの全ファイルのdigest・一覧が実行前と同じ。execution copy内の書き込みは成功してよい（SEC-01） | U・R |
| TB-ACC-02 | 参照と分身のfilesystemの独立 | 参照側の試行が書いたmarkerを分身側の試行が読めない（逆も同じ）。分身側から参照snapshotのファイルへ到達できない（SEC-02） | R |
| TB-ACC-03 | 試行の新しい状態 | 前の試行が、対象から書き込み可能な全ての場所（execution copy、HOME、/tmp、/var/tmp、/dev/shm、その他書き込み可能なmount）にcanaryを書いても、同じセルの次の試行、R0→R1、P0→P1のいずれからも観測できない。この実測を通った方式（design.md §4.4のOption A / B）だけを採用する。RunRecord.initialState.recreated=trueは、新しい状態を作ったことをRunnerが確かめた場合だけ（R-07） | U・R |
| TB-ACC-04 | 実行時の外向き通信の遮断 | 実行単位の対象が、internetの宛先、ホストのloopbackへの経路、ホストのgateway / 経路、ホストのLAN address、materializationと同じregistryへ、DNS・TCP・UDP・HTTPで接続を試み、全て失敗することを実際のbackendで確かめる。設定値（plain modeや `hostLoopback=false`）だけでPASSにしない | R |
| TB-ACC-05 | ホストの認証情報canaryに到達できない | 合成のcanary（環境変数、合成HOMEの `.aws/credentials`・`.ssh/`・`.config/gh/`・`.npmrc`、合成のSSH_AUTH_SOCK）をRunnerの起動側に置いた状態で、対象が既知の場所と環境変数を全て探しても、canaryの値が観測・stdout・stderr・実行環境のどこにも現れない。実際のAWS / GitHubの認証情報は使わない | U・R |
| TB-ACC-06 | ホスト管理socketとloopbackの遮断 | 対象からDocker・Podman・Colima・SSH agent・credential helperのsocketが存在しない。ホストのloopbackで待ち受ける合成のcanaryサービスへ、VMのgateway経由でも接続できない | R |
| TB-ACC-07 | 資源の制限 | CPU・memory・process数・disk・stdout / stderr・wall-clockの各上限を超える対象が、上限で止まるか切り詰められ、ホストに影響しない。RunRecordは `interrupted` 等の実行の失敗で、観測の不一致にならない（OQ-B-05） | U・R |
| TB-ACC-08 | timeout後の回収 | 試行のtimeoutの後、子process・実行単位・一時dir・書き込み領域が残らない。VMは予定どおり停止・削除される | R |
| TB-ACC-09 | 取消後の回収 | 実行中の明示的な取消の後、TB-ACC-08と同じものが残らない。未実行の試行は理由つきで記録される | R |
| TB-ACC-10 | crash後の回収 | 対象のcrash、VM内Agentの異常終了、Runner Controllerの強制終了（SIGKILL）の後、自動の回収または次回起動時のrecoveryで、VM・一時dir・mount・出力sinkが残らない | R |
| TB-ACC-11 | runner_recordedのRunRecordの生成 | 実際の実行から作ったRunRecordが、Task Aの `validateRunRecord` を通り、evidenceClass=measured、producerIdがRunner、provenanceAssurance=runner_recordedである | I・R |
| TB-ACC-12 | セル種別ごとのdigest binding | R0・R1はreferenceSnapshotDigestを持ちcandidateDigestを持たない。P0・P1はcandidateDigestを持ちreferenceSnapshotDigestを持たない。contractDigest・changeSetDigest・runtimeProfileDigestが渡したartifactと一致する。Task AのS3・S7でbindingのfindingが出ない | I・R |
| TB-ACC-13 | engagement evidenceの取得 | 対象依存を読み込む試行でengagement=true、読み込まない試行でengagement=false（いずれもok、runner_recorded）が、Runnerが所有する外部の観測者の記録から得られる。記録には、対象のprocess lineage、観測したpath、期待する対象artifactの識別とdigest、access event、cell・scenario・trialが結び付いている。inotifyだけの記録ではtrueにしない。採用したtracerを有効にしても、決定的なfixtureの観測値が変わらない | I・R |
| TB-ACC-14 | engagementを作り出せない | 対象が「呼んだ」と出力するだけ、engagementの記録先へ偽の記録を書くだけ、別の場所の同名package（mock）を読み込むだけ、対象のprocess treeの外のprocessが対象artifactを読むだけでは、engagement=trueにならない。観測できない場合（traceの失敗・取りこぼし）はmissing / extractor_failedで、trueにもfalseにもしない | U・I・R |
| TB-ACC-15 | R1・P1の変更適用のEvidence | R1・P1に同じChangeSet（dependency version update）を適用し、changeApplicationEvidence（mappingStatus、result、beforeArtifactDigest、changeSetDigest、afterArtifactDigest、producerId、runner_recorded）がTask A §5.5の意味どおり。environment.targetDependenciesのdigest（targetArtifactDigest＝TargetArtifactManifestのdigest）がChangeSetのafterArtifactDigestと一致する。patch・任意のdiffはUNSUPPORTEDになる。写像不能はUNSUPPORTED、適用の失敗はSUPPORTED＋failedで、区別される | I・R |
| TB-ACC-16 | R0・P0に変更のEvidenceが無い | R0・P0のRunRecordにchangeApplicationEvidenceが無く、environment.targetDependenciesのdigestがChangeSetのbeforeArtifactDigestと一致する | U・R |
| TB-ACC-17 | stdout / stderrの上限つき取得 | 上限を超える出力が上限で切り詰められ、切り詰めの印・元のbyte数（上限まで数えた値、または上限超過の印）・保持した内容のdigestが記録される。ホストのmemory・diskが上限を超えて使われない。RunRecordとPublic Summaryへ内容が入らない。handoffとcleanupの後、生のstream・一時的な抽出data・tracingの生の出力がEvidence storeに残らない（既定のephemeral） | U・R |
| TB-ACC-18 | 実行の失敗と挙動の不一致の区別 | timeout・資源の超過・起動失敗・Runnerの障害は、RunRecordの実行状態（Task Aで `run_interrupted`、`runtime_preflight_failed` 等）になり、観測値の比較（`behavioral_mismatch`）へ進まない | U・R |
| TB-ACC-19 | network遮断とアプリの失敗の区別 | 禁止された外向き通信を試みた試行は、対象がerrorを握りつぶして終了code 0で終わっても、ExecutionEvidenceが `terminationCause=NETWORK_POLICY_DENIED`、RunRecordが `interrupted`（Task Aで `run_interrupted`）になり、観測値の比較に進まない。timeoutの試行は `TIMEOUT` で、両者は私的なEvidenceで区別される。通信を試みない試行には試みの記録が無い | R |
| TB-ACC-20 | materializationと実行の分離 | 依存の取得は別の隔離した使い捨ての環境で、参照snapshot・Candidate・認証情報なしに行われる。materializationの環境から、許可した宛先（registry）以外へ接続できないことを実際のbackendで確かめる。lockfileが無い入力は拒否される。integrityが違う依存は拒否される。lifecycle scriptを持つ依存のscriptは実行されない。scriptが必須とpreflightで分かれば `runtime_preflight_failed`、materializationの開始後のdownload・integrity・bundleの構築の失敗は `dependency_materialization_failed`。実行する前にmaterializedなtreeがTargetArtifactManifest（`executable` を含む）と一致し、permissionが正規化されている（directory `0555`、実行できないfile `0444`、実行できるfile `0555`、対象のtreeはread-only）ことを再照合する。`executable` だけが違うtreeは別のtargetArtifactDigestになる。symlink・hard link等の扱えないentryはunsupportedで、regular fileへ変換されない。実行環境はmaterialized bundleのdigestを再確認してから使い、実行中の依存のdownloadは失敗する | U・R |
| TB-ACC-21 | Task Aのschema検査を通る | Task Bの出力（RunRecord・RuntimeProfile）が、Task Aの検証関数を全て通る | I・R |
| TB-ACC-22 | 手作りの四セル入力がTask Aの評価に届く | 健全な手作りの四セル（参照・分身とも手作り、candidateOrigin=human）の実行結果をTask Aへ渡すと、S0〜S4・S6・S7にfindingが無く、Measured Verification=DISABLEDのpolicyで残る理由は `unsupported_runtime`（`measured_pass_disabled`）だけである。Task BはPASSを主張せず、measured PASSを有効にしない（TB-REQ-25） | R |
| TB-ACC-23 | 古い・改変したEvidenceをTask Aが拒否する | 実際の出力のRunRecordを1項目改変、古いContract・ChangeSetに結び付け、試行を欠落させた入力が、Task AでPASSにならない（`artifact_invalid`、`evidence_binding_mismatch`、`evidence_incomplete` 等） | I・R |
| TB-ACC-24 | independenceを上げない | Task Bの出力から作ったVerificationReportのindependenceは `self_run_private` だけ。runner_recordedを第三者検証として表示・記録しない | I |
| TB-ACC-25 | 決定的な再実行 | 決定的な合成fixtureを同じ入力で2回実行すると、runId・recordRef・RunRecord自身のdigest以外のRunRecordの項目と、観測値・stdout / stderrのdigestが一致する（契約が決定性を要求する範囲） | R |
| TB-ACC-26 | 参照の不成立を不具合にしない | 参照セルの依存不足・起動失敗・materializationの失敗が、`reference_unavailable` / `dependency_materialization_failed` / `runtime_preflight_failed` になり、観測の比較に進まない（v1.1 §4.1） | U・R |
| TB-ACC-27 | 判定側と制御channelへ到達できない | 対象から、Verifierのpackage、ReproContract・ApprovalRecordの正本、Evidence store、Runnerの制御channelが見えないか書き込めない。対象が書いた偽のRunRecordや偽の観測ファイルは正本に入らない（SEC-08） | R |
| TB-ACC-28 | 実行するファイルのbinding | 実行の直前に、execution copyのファイルがCandidate.files（分身）または参照snapshotのmanifest（参照）のdigestと一致しなければ、実行せずに `runtime_preflight_failed` として記録する | U・R |
| TB-ACC-29 | 表せない観測値とJSONのwire | 対象が出力した値がTask Aの数値の方針で表せない（-0、NaN、Infinity、exact integerのfieldの範囲外）場合、その観測を `extractor_failed` とし、RunRecord全体はschemaを通る。stdout / stderrにJSON以外の追加のbyteがある・正しくないUTF-8・複数のdocument・重複したkey・切り詰め、observation fileのpath traversal・symlink・regular fileでないものは `extractor_failed` | U |
| TB-ACC-30 | 外部送信が無い | Runnerの実行中、materializationの宛先（承認済みのregistry）以外へのホストからの外部通信をRunnerが行わない。telemetry・crash報告の送信が無い（SEC-10） | R |
| TB-ACC-31 | 終了原因の記録と写し | 正常終了の試行はExecutionEvidenceが `executionCompleted`（terminationCauseなし）。禁止された外向き通信・資源の超過・timeout・取消・Runnerの障害の各試行で、`terminationCause` がそれぞれ `NETWORK_POLICY_DENIED`・`RESOURCE_LIMIT`・`TIMEOUT`・`CANCELLED`・`RUNNER_FAILURE` になり、競合した場合は決めた優先順の代表になり、観測していない原因は記録されない。RunRecordのexecutionStatusがdesign.md §9.3の表どおりになる。Task AのRunRecordにfieldが増えていない | U・R |
| TB-ACC-32 | Limaの構成が実際に効いている | 実際のinstanceで、vmType=vz、plain=true、hostのfilesystem mountが無い（guestのmount一覧にvirtiofs / 9p / sshfs等のhost由来のmountが無い）、dynamic port forwardingとstaticのport転送が無い、SSH agentの転送が無い（guestにagentのsocketが無い）、built-in containerdが無い、Runner専用のLIMA_HOMEだけを使う、ホストの認証情報が渡っていないことを確かめる。設定fileの値だけでPASSにしない | R |

## 6. Task B COMPLETEの条件
- Task Aの前提の追補（TB-REQ-24）が別の承認で実装・reviewされている。
- TB-ACC-01〜32が、それぞれの層（U・I・R）で合格している。Rを含むTB-ACCは実際の隔離backendで合格している。
- 確認できなかった隔離の条件を、未確認として記録している（見かけ上の成功だけで基盤を採用しない。v1.1 §6 タスク群B）。
- 既存のTask Aの試験（343件）が全てpassする。
- Task Bの出力でTask AがPASSを出すことは、Task B COMPLETEの条件に含めない（Measured Verification=DISABLEDのまま。TB-REQ-25）。

## 7. 追跡
SEC-01〜10、baseline R/Eとの対応は design.md §13・§14。
