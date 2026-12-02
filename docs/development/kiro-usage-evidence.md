# Kiro Usage Evidence（公開用）
状態: 骨格のみ。実績はまだ記録していない。記載は実際に起きたことに限り、推測や後付けをしない。

## 記載ルール
- Kiro機能の「使った数」ではなく、何を改善したかを書く。使っていない機能は書かない。
- 観測できた効果と、観測できなかったことを分ける。効果が確認できないものは Limitation に書く。
- 含めないもの: 秘密、認証情報、絶対パス、machine ID、profile ARN、アカウントID、環境固有情報、生ログ。
- 準備期間のEvidenceと製品開発Evidenceを別の節に分ける。準備期間の日付を製品実装の開始日にしない。
- Human review は、人間が内容を確認した後に記入する。未確認のものは NOT_REVIEWED。

## 記録欄（各エントリの形式）
| 項目 | 内容 |
|---|---|
| Date | 実際に作業した日付（YYYY-MM-DD） |
| Development phase | 準備 / 設計 / 実装 / テスト / 公開 のいずれか |
| Kiro feature | Specs / Steering / Hooks / Skills / MCP / Powers / Custom Agents など |
| Problem | Kiroを使う前に何が問題だったか |
| How Kiro was used | 具体的に何をどう使ったか |
| Observable effect | 観測できた変化。比較できる場合は前後の差 |
| Evidence | 関連ファイル、コミット、テスト結果など。公開できるもののみ |
| Limitation | 確認できていないこと、効果が限定的だった点、失敗 |
| Human review | NOT_REVIEWED / REVIEWED（日付） |

## 1. 準備期間のEvidence（製品開発前）
この節は準備作業の記録であり、製品実装のEvidenceではない。
（エントリ未記入）

### Task B Design Closure（Isolated Runner / Evidence Acquisition、設計だけ）
- Date: 2026-11-02
- Development phase: 設計
- Kiro feature: Specs（`.kiro/specs/02-isolated-runner-evidence/` のrequirements・design・tasksを新規作成）、Steering（`00-product.md` の「現在のphaseは `prep-policy.json` だけで決まる」に従い、`10-engine-verifier.md` の固定のphaseの記述を、`prep-policy.json` を参照する記述へ更新）、web search（Limaの既定のmountと、Apple `container` の構成を公開資料で確認）
- Problem: Task Aへ渡すEvidenceを実際の隔離環境から取得する方法を、製品コードを書かずに設計する必要があった。
- How Kiro was used: Kiroのagentが、環境を観測だけで確認し（install・downloadなし）、隔離backendを比較し、Task AのRunRecordの型（`packages/verifier-core/src/contracts/artifacts.ts`）とbaselineのSEC-01〜10・ADR-03を読んで、要件・受入・設計・open questionを書いた。
- Observable effect: 観測できた事実のみ。(1) このmachine（macOS 26.6.2、Apple M5、32 GiB）には、Lima・Docker・Podman・Colima・QEMU・Apple `container` 等のLinux VM / container基盤が見つからなかった。Virtualization.framework、Hypervisor.framework（`kern.hv_support=1`）、`sandbox-exec`、Homebrewは存在した。agentのcommandはOSのSandboxの内側で実行され、観測はPATHと既知のinstall先に限った。(2) どの推奨backendもinstallと人間の承認が必要なため、選定をopen question（OQ-B-01）として残した。(3) 設計中に、Task Aの判定が `RunRecord.initialState.recreated` の値を使っていない（schemaの検査だけ）ことを確認し、Task Aの意味は変えずにOQ-B-10として記録した。(4) Task AのRunRecordの実行状態の集合に、timeout・資源の超過・外向き通信の試みを表す値が無いことを確認し、既存の `interrupted` へ写す案と、Task Aへ状態を足す案をOQ-B-04・05として記録した。(5) Specの矛盾による停止は起きていない。(6) `npm test` は343件全てpass、typecheckはエラー無し、準備の検査は全て成功（`check.test.mjs` は48件）。
- Observable effect（人間のレビュー1回目、DESIGN_REVIEW = CONDITIONAL の後）: 観測できた事実のみ。(7) 人間のレビューで、inotifyだけでengagementを決める案はauthoritativeなEvidenceとして却下され、補助だけになった。engagementの意味は「Runner所有の外部の観測者が、対象のprocess treeから承認された対象artifactのfileへのaccessを観測した」に決まり、主な方式の候補は外部のsyscall tracing（B1で実測）になった。(8) Lima＋VZがB1でprobeするprimary candidateになった（最終の採用ではない）。Apple `container` はsecondary candidateになった。(9) agentが設計中に見つけたTask Aの `initialState.recreated` の不足は、人間の決定でTask B実装の前提の追補（verifierVersion 0.5.0）になった。(10) 反映の作業中に、人間の決定の「必要値の欠落を `evidence_incomplete` にする」が、Task AのTA-ACC-24（schemaの必須fieldの欠落は `artifact_invalid`）と衝突しうることに気づき、Task Aの意味を変えずにOQ-B-16として記録した。(11) OQ-B-14の人間の決定が、未決のOQ-B-12の主な内容（scriptが必須の依存は対象外）を含んでいることに気づき、OQ-B-12に残る論点（対象外の記録の実行状態）を注記した。(12) Limaのplain modeとhostLoopbackの仕様を公開資料で確かめた。製品コードとbackendのinstallは無い。
- Observable effect（人間の最終レビュー、DESIGN_REVIEW = PASS_PENDING_DOCUMENT_UPDATE の後）: 観測できた事実のみ。(13) 人間の最終レビューで、残りのOQ（OQ-B-02・03・06・08・11・12・13・15・16）が決まった。Kiroが推奨した「対象artifactのdigestはtarballのsha256だけ」（OQ-B-06）は採用されず、sourcePackageIntegrityと `sha256(JCS(TargetArtifactManifest))` を分ける設計になった。Kiroが置いた正常終了の原因 `EXITED` は採用されず、正常終了は `executionCompleted` で表すことになった。Kiroが置いた原因の優先順（Runnerの障害を最優先）は採用されず、policy違反を最優先、Runnerの障害を最後にする順になった。OQ-B-16はKiroの推奨（(1)(a)、(2)(b)）どおりに決まった。(14) 反映の作業中に、agentがTargetArtifactManifestへfile mode（実行可能bit）を加える案を書きかけたが、人間が決めた最低限の項目に無いため加えず、modeをidentityに含めないことを限界として記録した。(15) Design Closureで資源の数値を推測しないという決定に従い、設計にあった数値の案（timeout、memory等）を消し、B1で測定する項目にした。(16) semantic open questionは0件になり、B1の実測で決める項目を `EMPIRICAL_DECISION_PENDING_B1` として分けた。(17) 製品の安全性と隔離の成功は、まだ何も実測していない。
- Observable effect（Design Closureのcommit `f4824f8` の後の人間のレビュー、DESIGN_APPROVED_WITH_ONE_AMENDMENT）: (18) TargetArtifactManifestの最初のDesign Closureの後、人間のレビューで実行可能の意味（executable semantics）の不足が指摘され、regular fileの `executable`（boolean）がmanifestのidentityに加わった。full Unix modeは加えない。materializationでpermissionを正規化する設計（0555 / 0444 / 0555）も加わった。(14)でagentがmodeを加えかけて取りやめた件は、人間の最終レビューの最低限の項目に従ったもので、その結果の不足がこのレビューで指摘された。
- Evidence: `.kiro/specs/02-isolated-runner-evidence/requirements.md`、`design.md`（§1 環境、§2 比較、§16 open question）、`tasks.md`、`prep-policy.json`、`tools/prep/check.mjs`、`tools/prep/check.test.mjs`。
- Limitation: 設計だけで、隔離の性質は何も実測していない。backendの起動時間等の評価は公開情報と一般的な性質による推定。決定は全てPROPOSEDで、人間の承認は無い。steering `10-engine-verifier.md` の規則（四セルの独立、参照の依存不足を不具合と扱わない）はTB-REQ-07・19と一致するが、同じ内容が人間の指示にもあったため、steeringが設計に与えた影響を分けて示せない。比較対象は取っていない。
- Human review: APPROVED（2026-11-02、Task B Designの人間の最終レビュー。承認の対象は観測事実の記録だけで、製品の安全性・隔離の成功は主張しない）

### Task A 0.5.0 Integrity Amendment（GitHubの外部レビューの指摘への対応）
- Date: 2026-11-03
- Development phase: 実装 / テスト / CI
- Kiro feature: Specs（Task A requirements.md TA-ACC-46〜48、design.md §9.11、tasks.md §4.5、Task B design.md §11.3）、steering（`prep-policy.json` の限定の承認に従う）
- Problem: GitHub上の実sourceの外部レビューで、Task A Verifierのintegrityの不足が見つかった。発見したのはexternal human / ChatGPT GitHub reviewで、Kiroではない。指摘: (a) `initialState.recreated` の不足が実装上も確認された（設計上はTask B Designで既知、OQ-B-10）。(b) ReproContract.targetDependenciesの同じ名前の重複。(c) Candidate.filesの同じpathの重複。(d) RunRecordのrunId・試行のidentity、Approvalのidentityの曖昧さ。(e) `checkReportSelfConsistency` が軸とoverallVerdictの論理の整合を確かめていなかった。
- How Kiro was used: Kiroのagentが、製品codeを変える前に、期待結果を先に書いたred test（`packages/verifier-core/test/integrity.test.ts`、14件）を追加して0.4.0で実行し、失敗を確かめてから実装した。
- Observable effect: 観測できた事実のみ。(1) 修正前の0.4.0でred test 14件のうち11件が失敗し、3件が通った。通ったのは、schemaの欠落が `artifact_invalid` であること、補足のセルが判定を変えないこと、改変していないreportがCLEARであることの3件（いずれも既存の挙動の確認）。(2) 0.4.0で観測した値: recreated=falseのrequiredな試行を含む入力はoverall PASS。measuredの記録のrecreated=falseにS6のfindingが無い。同じ名前の対象依存を2つ持つReproContract・RunRecord、同じpathを2つ持つCandidateをvalidatorが受理した。同じrunId、同じ試行のidentity、同じ（kind、approvalId）のApprovalを含む入力はoverall PASS。正しいdigestで再sealした「軸FAIL・overall PASS」のreport（Case A）と、NOT_APPLICABLEの軸の項目を消したreport（Case D）は `checkReportSelfConsistency` でCLEAR。Case B・Cと overall NOT_APPLICABLEは、同じ試験の中でCase Aの検査で止まったため、0.4.0での単独の結果は観測していない。version testは0.4.0で失敗した。(3) 実装の後、red test 14件は全てpass。(4) 全体の実行で既存の試験1件（契約のrule名の抽出の試験）が失敗した。原因は試験の抽出の仕組みが、新しく足したcodeのfield名 `'name'` をrule名として拾ったことで、抽出の除外の一覧（field名の一覧）に `name` を加えた。期待値は変えていない。(5) 既存のTA-ACC-01〜45と偽候補F1〜F20の試験は変えずに全てpass。version以外の既存の期待値は変えていない（versionの期待値2件は0.5.0へ更新）。(6) `npm test` は357件全てpass、typecheckはエラー無し。policy digestは変わっていない。 (7) 承認を閉じた後、準備の検査（`check.test.mjs`）は49件全てpass（Task A 0.5.0の承認の記録の試験を1件追加）。 (8) GitHub Actionsの検査（`.github/workflows/verify.yml`）を加える前に、tracked fileだけを別のdirectoryへ書き出して同じcommandを手元で実行したところ、`node tools/prep/check.mjs` が `document_missing` で失敗した。原因は、checkerが必須とする `docs/worklog/current.md` がgitignoreで、clean checkoutに無いこと。workflowに、CIの作業copyの中だけでplaceholderを作る手順を加えた（commit・pushはしない）。checkerの必須の一覧は変えていない。この扱いは人間の確認の対象。GitHub上でのworkflowの実行結果は、このentryの時点で観測していない。 (9) 人間のローカルレビュー（PASS_WITH_ONE_CI_CORRECTION）で、placeholderの方式は採用されなかった。`docs/worklog/current.md` はinternal-onlyのため、checkerの必須の一覧（REQUIRED_DOCS）から外し、clean checkoutそのものを検査する方針に変わった。workflowのplaceholderの手順を削除し、checkerの自己試験の一時copyにも内部worklogを含めないようにした。current.mdが無くても検査が通ることと、REQUIRED_DOCSに `docs/worklog/` を含めないことを確かめる試験を加えた。tracked fileだけの一時directory（current.mdを作らない）で、CIと同じcommandが全て成功することを手元で確かめた。
- Evidence: `packages/verifier-core/src/gates/s6-completeness.ts`、`src/gates/s0-s4-validation.ts`、`src/gates/s2-integrity.ts`、`src/validation/{repro-contract,run-record,artifacts}.ts`、`test/integrity.test.ts`、Task A design.md §9.11。
- Limitation: 全てsynthetic fixtureで、実測ではない。不足の発見は外部のレビューによるもので、Kiroが自分で見つけたものではない（(a)だけはTask B Designの作業でagentが設計上の不足として記録していた）。外部のレビュー（GitHub上の実sourceとremote CIの結果、reviewed commit `632ea35`）でAPPROVEDになった。remote CIの観測（外部のレビューの報告による）: `npm ci --ignore-scripts` PASS、`npm test` 357/357、typecheck PASS、`PREP_STATIC_OK checks=95`、`check.test.mjs` 50/50、`PREP_CI_ENTRY_OK`。Measured Verificationは無効、実環境での正しさ・製品の安全性と正しさは主張しない。
- Human review: APPROVED（2026-11-03、External GitHub Review。承認の対象は観測事実の記録だけ）

### Task B B1 Isolation Proof（開始と停止）
- Date: 2026-11-03
- Development phase: 実装の準備（承認の設定）/ 外部の取得の試み
- Kiro feature: steering（`prep-policy.json` の承認に従う）、web fetch（Limaのrelease metadataの確認）
- Problem: B1で、Lima v2.2.1（Darwin arm64）を検証してinstallし、実際のbackendで隔離の性質を実測する必要があった。
- How Kiro was used: Kiroのagentが、前提（branch `main`、HEAD `632ea35`、clean）を確かめ、branch `feat/task-b-b1-isolation-proof` を作り、Task A 0.5.0の状態の更新、`ci.mjs` の表示の修正、B1の承認（checkerのexactな承認と試験）を行った。次に公式のrelease metadataでarchiveのdigestを確かめ、archiveの取得を試みた。
- Observable effect: 観測できた事実のみ。(1) 手元の `origin/main` は `632ea35` だったが、`git ls-remote` はnetworkの制限で失敗し、remoteの現在の値は直接確かめていない（手元の追跡refの値だけ）。(2) GitHub APIのrelease metadataで、`lima-2.2.1-Darwin-arm64.tar.gz` のdigestが人間の提示した値 `sha256:9e9eacce…c66e` と一致した。SHA256SUMSのfileは別のoriginへのredirectのため取得していない。(3) Kiroのcommandの実行環境から `curl` でreleaseのURLへ接続すると `CONNECT tunnel failed, response 403` になり、archiveを取得できなかった。agentはSandboxの設定を変えず、別の経路での取得もせずに停止した。(4) Lima・VM・probeは何も実行していない。B1のTB-ACCは全てNOT_RUN。(5) `npm test` 357/357、typecheck OK、`check.test.mjs` 52/52、`PREP_CI_ENTRY_OK; scope=prep_checks_only`。
- Evidence: `prep-policy.json`、`tools/prep/check.mjs`、`tools/prep/check.test.mjs`、`tools/prep/ci.mjs`、Task B tasks.md §2。
- Limitation: 隔離の性質は何も実測していない。Limaのdigestはmetadataの値の照合で、archiveそのもののhashは計算していない。
- Human review: NOT_REVIEWED

### Task B B1 host-executed probe harness
- Date: 2026-11-03
- Development phase: 実装（probe harness）/ 静的試験
- Kiro feature: Specs（Task B design §3.1・§4.4・§5・§6・§10、tasks.md §2）、steering（`prep-policy.json` のB1の承認に従う）
- Problem: Kiroの実行環境のSandboxが外部への通信を拒否するため（直前のentry「Task B B1 Isolation Proof（開始と停止）」）、B1の実測をKiroの中から行えなかった。人間の決定で、Sandboxの方針を変えずに、利用者が通常のTerminalから実行するprobe harnessを作る方式になった。
- How Kiro was used: Kiroのagentが、固定値（`tools/b1/lib/pins.sh`）、取得と照合（`bootstrap-assets.sh`、利用者だけが実行するnetworkの段階）、Limaの構成のtemplate、guestのprobe（`guest/probe-guest.sh`）、実行の手順（`run-b1-probes.sh`）、生の記録からsummaryを作るsanitizer（`sanitize-evidence.mjs`）、静的試験（`tools/b1/test/harness.test.mjs`）を書いた。
- Observable effect: 観測できた事実のみ。(1) agentはnetwork・Lima・VMを使っていない。bootstrapとrunは実行していない（静的試験では、取得を伴わない失敗の経路だけを一時directoryで実行した: digestの不一致でbootstrapが止まり展開しない、assetが無いとrunが `B1_BLOCKED`（exit 3）で止まる）。(2) 静的試験の最初の実行で1件が失敗した。原因は試験側で、「override」等の語を探す検査が、観測名の `memory_enforced` 等の `force` にも当たった。検査を `--force`・`force-pass` 等の具体的な形に直した。(3) 静的試験13件は全てpass。`npm test` 357/357、typecheck OK、準備の検査は全て成功。(4) B1の実測はNOT_RUN。B1のTB-ACCは全てNOT_RUN。
- Evidence: `tools/b1/`、`docs/evidence/b1/README.md`、Task B tasks.md §2。
- Limitation: harnessは実際のLima・VMで一度も動かしていない。guestのprobeのscript（namespace・cgroup・nftables等の操作）は構文の検査だけで、guest上での動作は未確認。利用者の実行で失敗する箇所があれば、その結果をEvidenceとして記録して直す。
- Human review: NOT_REVIEWED

### Task B B1 harness: External Reviewの指摘の修正
- Date: 2026-11-03
- Development phase: 実装（probe harness）/ 静的試験
- Kiro feature: Specs（Task B design §5.1、requirements TB-REQ-04）、GitHub Actions（`npm run test:b1` を追加）
- Problem: GitHub上のExternal Review（reviewed commit `90c536b`、Draft PR #1、Actions SUCCESS）で、B1 harnessがFAIL_PENDING_FIXになった。指摘したのはexternal human / ChatGPT GitHub reviewで、Kiroではない。主な指摘: Lima v2.2.1の `LimaYAML` に `networkOpts.hostLoopback` が無い（v2.3以降の機能）。sanitizerの観測の「後の値が勝つ」扱い。VMとunitのledgerが削除の失敗でも `done` を書く。同じprocessの中でのrecovery。累積の1つのcounterだけのegressの判定。UDPの判定にTCPの結果を使う。listenerの準備の未確認。対象が自分のcgroupでないfileへ書く上限の試験。stderrの上限の未試験。TB-ACC-32の確認の範囲。workspaceのmodeの変更の未検出。展開したlimactlのbinaryの未確認。run metadataのpinの未照合。CIで `test:b1` を実行していない。
- How Kiro was used: Kiroのagentが、pinを機械可読の `tools/b1/config/pins.json` に一本化し、shell（`lib/pins.sh`）・sanitizer・試験が同じ値を読む形にした。guestのprobeの関数を試験からstubで呼べるようにし、host側の補助を `lib/host.sh`、Limaの構成の構造的な確認を `lib/lima-config-check.mjs` に分けた。試験を13件追加した。
- Observable effect: 観測できた事実のみ。(1) agentはnetwork・Lima・VMを使っていない。bootstrapとrunは実行していない。(2) 修正の後、既存の13件のうち4件が失敗した。原因は、試験の前提（固定のpinでない合成のrun metadata、`hostLoopback: false` の存在、scopeを見ない観測の組み立て）が今回の決定と変わったこと。試験の意図を保って前提を直した。(3) 追加した試験のうち1件が初回に失敗した。原因は試験のstubで、counterの位置をshellの変数に持たせていたため、command substitutionの中で進まなかった。fileで持つ形に直した。製品のharnessのcodeは変えていない。(4) `npm run test:b1` は26件全てpass。`npm test` 357/357、typecheck OK、準備の検査は全て成功。(5) macOSの `/bin/bash` は3.2で、run scriptに書きかけた連想配列（bash 4以降）を使わない形に直した。
- Evidence: `tools/b1/`、`.github/workflows/verify.yml`、`docs/evidence/b1/README.md`、Task B design §5.1・tasks.md §2。
- Limitation: harnessは実際のLima・VMで一度も動いていない。guestのprobeは構文の検査とstubでの関数の試験だけ。Lima v2.2.1の `limactl list --json` が `config` を含むかは実機で確認していない（含まなければTB-ACC-32はVERIFY_ERRORでPASSにならない）。B1 PASSではない。
- Human review: NOT_REVIEWED

### Task B B1 harness: cleanupとpositive controlの修正（2回目のExternal Review）
- Date: 2026-11-03
- Development phase: 実装（probe harness）/ 静的試験
- Kiro feature: GitHub Actions（B1のshellの構文の検査を追加）、Specs（Task B tasks.md §2）
- Problem: GitHub上のExternal Review（reviewed commit `c3ca4f4`、Draft PR #1、Actions SUCCESS）で、B1 harnessがもう一度FAIL_PENDING_FIXになった。指摘したのはexternal human / ChatGPT GitHub reviewで、Kiroではない。指摘: host listenerを `$( )` の中で起動していたためPIDが親のshellの登録に残らない、合成のUnix socketのpositive controlが無くTB-ACC-06がsocketの作成の失敗でもPASSしうる、VMのdeleteが失敗してもlistに無ければ `DELETED` になる、開始時のrecoveryが失敗しても続行する、unitの確認がvethとnft tableを見ていない、CIでshellの構文を検査していない。Lima v2.2.1の `limactl list --json` の `config` は、External Reviewが公式sourceで出力されることを確認した。
- How Kiro was used: Kiroのagentが、host listenerの起動と回収、socketのpositive control、VMの削除の判定、開始時のrecoveryを `lib/host.sh` の関数にし、guestのunitの確認にvethとnft tableを加え、vethの名前をledgerへ先に書く形にした。回帰試験を11件追加した（`tools/b1/test/cleanup.test.mjs`）。
- Observable effect: 観測できた事実のみ。(1) agentはnetwork・Lima・VMを使っていない。(2) 既存の試験1件（VMのledger）の期待を、今回の決定（deleteの失敗は存在の有無にかかわらず `VERIFY_ERROR`）に合わせて厳しくした。(3) 追加した試験の初回の実行で3件が失敗した。2件は、Kiroの実行環境のSandboxがsocketの待ち受けを拒否した（`nc: Operation not permitted`、nodeでも `EPERM`）ため。PIDの登録と回収の試験を偽の `nc` で行う形に変え、実際のUnix socketの試験は待ち受けが許される環境（CI）だけで実行し、Kiro側ではskipにした。残りの1件は試験の誤りで、`lib/common.sh` のerrexitで戻り値を受け取る前にshellが終了していた。(4) `npm run test:b1` は37件（36 pass、1 skip）。`npm test` 357/357、typecheck OK、準備の検査は全て成功、6つのshellの `bash -n` はOK。
- Evidence: `tools/b1/lib/host.sh`、`tools/b1/guest/probe-guest.sh`、`tools/b1/run-b1-probes.sh`、`tools/b1/sanitize-evidence.mjs`、`tools/b1/test/cleanup.test.mjs`、`.github/workflows/verify.yml`、`docs/evidence/b1/README.md`。
- Limitation: harnessは実際のLima・VMで一度も動いていない。実際のUnix socketのpositive controlの試験は、Kiro側では実行していない（CIの結果はこのentryの時点で観測していない）。Lima v2.2.1の `config` の出力は実機で未確認（EMPIRICALLY_NOT_YET_CONFIRMED）。B1 PASSではない。
- Human review: NOT_REVIEWED

### Task B B1 harness: 最初のactual runの早期終了への対応
- Date: 2026-11-03
- Development phase: 実装（probe harness）/ 静的試験
- Kiro feature: Specs（Task B tasks.md §2）
- Problem: 利用者が `5e08eea` で `bash tools/b1/run-b1-probes.sh` を初めて実行したところ、何も表示せずにshellへ戻り、summaryは作られなかった。B1_ACTUAL_PROBES_NOT_RUN（Isolation Result = NOT_EVALUATED）で、隔離のFAILではない。人間のレビューは、原因の候補として、`set -euo pipefail` の下の `tr -dc … < /dev/urandom | head -c 24` のSIGPIPEを挙げた。
- How Kiro was used: Kiroのagentが、canaryの生成をNodeの `crypto.randomBytes` の関数（`b1_canary_suffix`、pipelineなし）に替え、RAWの作成の直後にEXIT trapと運用の状態（`run-status.json`、閉じたstage）を置き、途中の終了で `B1_FAILED stage=<STAGE> exit=<CODE>` だけを表示する形にした。回帰試験を7件追加した（`tools/b1/test/early-exit.test.mjs`）。
- Observable effect: 観測できた事実のみ。(1) agentの手元で、`set -euo pipefail` の下の代入 `x="$(tr -dc … | head -c 24)"` は終了code 141でshellを終わらせた（SIGPIPE）。(2) 一方、当時のscriptの形 `export VAR="$(…)"` は、macOSの `/bin/bash` 3.2でもHomebrewのbash 5.3でも終了しなかった（`export` が置換の失敗の状態を隠す）。そのため、この行が今回の無表示の終了の原因だとは確認できていない。原因は未確認で、次の実行の `B1_FAILED stage=…` とprivateの `run-status.json` で特定する。(3) agentはnetwork・Lima・VMを使っていない。(4) `npm run test:b1` は44件（43 pass、1 skip）。`npm test` 357/357、typecheck OK、準備の検査は全て成功、`bash -n` は6件OK。
- Evidence: `tools/b1/lib/host.sh`、`tools/b1/run-b1-probes.sh`、`tools/b1/test/early-exit.test.mjs`、`docs/evidence/b1/README.md`。
- Limitation: 今回の無表示の終了の原因は確定していない。harnessは実際のLima・VMでprobeまで到達していない。B1 PASSでもFAILでもない。
- Human review: NOT_REVIEWED

### B1 harnessのLimaのsocket pathの長さとVMの回収（actual runの VM_CREATE の失敗の後）
- Date: 2026-11-03
- Development phase: 準備（B1 Isolation Proofのharness、合成の試験だけ）
- Kiro feature: Specs（tasks.md §2に実行の結果の分類を記録）
- Problem: 利用者がKiroのSandboxの外で `run-b1-probes.sh`（`e510b09`）を実行し、`B1_FAILED stage=VM_CREATE exit=1` で終わった。Limaのcreateのlogに、socket pathが131 byteでUNIX_PATH_MAX=104以上という拒否が出ていた。
- How Kiro was used: 原因の特定は利用者とExternal Reviewで、Kiroではない。Kiroのagentは指示された修正（専用の短いLIMA_HOME、RUN_IDのSHA-256による名前、createの前のpreflight、intent / created / doneのledgerとfail-closedのrecovery、運用の状態のoperation）を `tools/b1/lib/host.sh` と `tools/b1/run-b1-probes.sh` に実装し、`tools/b1/test/path-ledger.test.mjs` を加えた。作業の途中でchatのcontextが要約され、要約から再開した。
- Observable effect: 観測できた事実のみ。(1) 既存の試験2件が新しい関数の引数・名前で失敗し、確認の対象を新しい形に合わせて直した（弱めていない）。回収の試験1件は、intentだけでinstanceが無い場合にdeleteを実行しない新しい規則のため、delete失敗のcaseを `created` のledgerに直した。(2) 新しい試験の初回の実行で2件が失敗した。原因は試験側（runTagの末尾の改行、vm_upの試験で一時directoryのhomeがsocketの予算を超えていた）。直して全てpass。(3) Kiroは実際のLima・VM・networkを実行していない。
- Evidence: `tools/b1/lib/host.sh`、`tools/b1/run-b1-probes.sh`、`tools/b1/test/{path-ledger,cleanup,early-exit}.test.mjs`、`docs/evidence/b1/README.md`、tasks.md §2。
- Limitation: 全て合成の試験で、実機のLimaでの動作は未確認。実際の隔離の結果は無い（NOT_EVALUATED）。Measured VerificationはDISABLEDのまま。
- Human review: NOT_REVIEWED

### B1 runtime homeの永続化とstatの移植性（External Review of ba33552の後）
- Date: 2026-11-03
- Development phase: 準備（B1 Isolation Proofのharness、合成の試験だけ）
- Kiro feature: Specs（tasks.md §2にreviewの指摘と修正を記録）
- Problem: External Review（FAIL_PENDING_FIX）が、GitHub Actions（Linux）でのB1の試験1件の失敗（statのfallbackの連結）と、`/private/tmp` の下のruntime homeが消えた場合に `created` のVMを確認付きで回収できなくなる設計の欠陥を指摘した。前回のKiroの修正は、この二つを見つけていなかった。
- How Kiro was used: 原因の特定と方針はExternal Review。Kiroのagentは、statの書式をOSで分け、runtime homeを `$HOME/.prb1-lima` に移し、記録したhomeが無い場合を `VERIFY_ERROR` にし、専用のhomeを開始時の回収の後にだけ作る順にした。`tools/b1/test/home-persistence.test.mjs` を加えた。
- Observable effect: 観測できた事実のみ。(1) 修正の後、既存の試験9件が、存在しないruntime homeを渡していたため失敗した。期待値は変えずに、試験で記録するhomeを実在のdirectoryにした。(2) 既存の試験1件が、HOMEの無い環境でpathが空のまま判定され、意図せずpassしていたことに気づき、実在のHOMEを渡す形に直した。(3) 新しい試験の初回で2件が失敗した。原因は試験側（呼び出しの記録に旧方式の実演の分が含まれていた、host.shのcommentに `/private/tmp` の語があった）。(4) Linuxでの実行はKiroの環境では行っていない（偽の `uname` と `stat` でGNUとBSDの挙動を再現した）。Kiroは実際のLima・VM・networkを実行していない。
- Evidence: `tools/b1/lib/host.sh`、`tools/b1/run-b1-probes.sh`、`tools/b1/test/{home-persistence,path-ledger,cleanup,integrity}.test.mjs`、`docs/evidence/b1/README.md`、tasks.md §2。
- Limitation: 全て合成の試験で、実機のLimaとGitHub Actionsの結果は未確認。実際の隔離の結果は無い（NOT_EVALUATED）。Measured VerificationはDISABLEDのまま。
- Human review: NOT_REVIEWED

### B1 guest observationのclosed token契約（actual runのSANITIZEの失敗の後）
- Date: 2026-11-03
- Development phase: 準備（B1 Isolation Proofのharness、合成の試験だけ）
- Kiro feature: Specs（tasks.md §2に実行の結果の分類を記録）
- Problem: 利用者がKiroのSandboxの外で `run-b1-probes.sh`（`ac7956c`）を実行し、SANITIZEで `raw_observation_token:26` になった。External Reviewがraw値を表示せずに、26行目がkernelの観測で小文字と記号を含むことを確認した。
- How Kiro was used: 原因の特定はExternal Review。Kiroのagentは、guestのproducerをsanitizerの契約（`/^[A-Z0-9_]{1,64}$/`）に合わせる修正（`b1_closed_token`）、全ての動的なobservationの監査、producerとsanitizerを1本で固定する試験（`tools/b1/test/token-contract.test.mjs`）を実装した。前回までのKiroの試験は、producerの出力とsanitizerの契約を別々にしか確かめておらず、この食い違いを見つけられなかった。
- Observable effect: 観測できた事実のみ。(1) 新しい試験は、旧producerに一時的に戻すと9件中7件が失敗し、修正後は全てpassした。(2) 監査の試験は、`obs` の呼び出し全てについて、観測値がリテラルのtokenか、レビュー済みの閉じた生成元（`cmp_ns`、`classify_limit_raise`、`unit_leftovers`、`$dropped`、`b1_closed_token`）であることを確かめる。(3) os_id・os_version・archも同じ契約の外にあり得た（記号を含むIDや長い値）ため、同じhelperに通した。ptrace_scopeにも適用した。(4) Kiroは実際のLima・VMを実行していない。guestの `uname` は偽物で再現した。
- Evidence: `tools/b1/guest/probe-guest.sh`、`tools/b1/test/token-contract.test.mjs`、`docs/evidence/b1/README.md`、tasks.md §2。
- Limitation: 全て合成の試験。実機のguestのkernel文字列での確認は、新しいactual runが必要。失敗したrunのrawは保存し、PASSの根拠に使わない。Isolation Result = NOT_EVALUATED。Measured VerificationはDISABLEDのまま。
- Human review: NOT_REVIEWED

### 最初の評価可能なB1 actual runの失敗の修正（TB-ACC-04・05・06・07、B1-F）
- Date: 2026-11-03
- Development phase: 準備（B1 Isolation Proofのharness、合成の試験だけ）
- Kiro feature: Specs（tasks.md §2に実測の結果と分類を記録）
- Problem: 利用者がKiroのSandboxの外で `run-b1-probes.sh`（`e3d2207`）を実行し、初めてAcceptanceまで評価できた。TB-ACC-04・05・07とB1-FがFAIL、TB-ACC-06がNOT_RUN。TB-ACC-05とB1-Fの原因はExternal Reviewが特定した（Kiroがコードで確認）。TB-ACC-04・07はExternal Reviewが測定の不足と分類し、方針を示した。
- How Kiro was used: Kiroのagentは、失敗のsanitized summaryをbyte単位のまま `docs/evidence/b1/history/` に記録し、修正を実装した（canaryの変数名の実行時の組み立て、artifactのrootの正規化、`netdev` ingress hookのpolicyと要素ごとの確認・positive control・宛先専用のcounter、limit-raiseの閉じた診断とunitの中のcgroup2の張り直し、NodeのUnix socket helper、以前のsummaryの保存の確認）。TB-ACC-04・07の原因（forwardingが無効なため旧方式のhookにpacketが届かない、`ip netns exec` が `/sys` を張り直してcgroup2が消える）はKiroの仮説で、実機では未確認。
- Observable effect: 観測できた事実のみ。(1) 新しい試験 `tools/b1/test/remediation.test.mjs` の初回で3件が失敗した。原因は、試験のstubが壊れたcounterを再現していなかったこと、試験の記録のREADMEが未作成だったこと、`b1_kill_listeners` が既に終わったprocessの `kill` の失敗で `set -e` の下で中断すること（harness側の不具合。cleanupは `set +e` の下で呼ばれるため実行時には影響しなかった）。(2) 監査の試験が、新しい生成元13件を未レビューとして検出した。それぞれが閉じた値だけを出すことを試験で確かめてから、レビュー済みの一覧に加えた。(3) 既存の試験3件を新しい前提（policyの準備済み、Nodeのsocket helper）に合わせた。期待値は変えていない。(4) Kiroは実際のLima・VMを実行していない。
- Evidence: `tools/b1/guest/probe-guest.sh`、`tools/b1/lib/host.sh`、`tools/b1/lib/unix-socket.mjs`、`tools/b1/run-b1-probes.sh`、`tools/b1/test/remediation.test.mjs`、`docs/evidence/b1/history/2026-11-03-harness-e3d2207/`、tasks.md §2。
- Limitation: 全て合成の試験。netdev ingress・cgroup2の張り直し・Nodeのhelperは実機で未確認。修正後のIsolation ResultはNOT_EVALUATED。Measured VerificationはDISABLED、Final Isolation BackendはNOT_APPROVED。
- Human review: NOT_REVIEWED

### B1のlimit-raiseの証明のためのcgroup viewの隔離（2回目の評価可能なrunの後）
- Date: 2026-11-04
- Development phase: 準備（B1 Isolation Proofのharness、合成の試験だけ）
- Kiro feature: Specs（tasks.md §2に実測の結果と分類を記録）
- Problem: 2回目のactual run（`b946b68`）で、TB-ACC-04・05・06とB1-Fの修正が実測で確かめられた。TB-ACC-07だけが残り、targetから自分のlimit fileが見えなかった（`*_limit_file_visible` NO）。External Reviewは、通常の階層を張り直す前回の方式を退け、cgroup namespaceでtargetの見えるcgroupをunitに限る方針を示した。
- How Kiro was used: Kiroのagentは、summaryをbyte単位のまま `history/` に記録した。runIdは、rawの完了時刻とsummaryの書き込み時刻の一致で特定し、rawの中身は読んでいない。その後、cgroup namespaceとnamespace専用のcgroup2のmountを実装した。親・兄弟の可視性を閉じた診断で確かめ、兄弟はdecoyのcgroupで確かめる。unitのcgroupのdirectoryだけを0755にした。`tools/b1/test/cgroup-view.test.mjs` を加えた。原因（`umask 077` のため `/sys/fs/cgroup/b1` と各unitのcgroupが0700になり、targetが辿れない）はKiroのコードの読みで、実機では未確認。
- Observable effect: 観測できた事実のみ。(1) 新しい試験11件は初回で全てpassした。試験が空回りしていないことを確かめるため、実装を6通りに一時的に壊した（親・兄弟の確認の削除、decoyの無視、cgroupへの参加の削除、`--cgroup` の削除、namespaceの作成の確認の削除）。どれも試験の失敗で検出され、元に戻した。(2) 既存の試験の期待値を1件、より厳しくした。globalなpath（`/b1/mem`）の見え方は、以前はDENIEDになりえたが、今はVERIFY_ERRORになる。(3) Kiroは実際のLima・VMを実行していない。
- Evidence: `tools/b1/guest/probe-guest.sh`、`tools/b1/test/cgroup-view.test.mjs`、`tools/b1/test/support/cgroup-view.mjs`、`tools/b1/test/remediation.test.mjs`、`docs/evidence/b1/history/2026-11-04-run-b1-20261103T150651Z-14145-harness-b946b68/`、tasks.md §2。
- Limitation: 全て合成の試験。Ubuntu 26.04のkernel・util-linuxでのcgroup namespaceとprivateなcgroup2のmountの挙動は、実機で未確認。Measured VerificationはDISABLED、Final Isolation BackendはNOT_APPROVED。
- Human review: NOT_REVIEWED

### エントリ雛形
- Date:
- Development phase: 準備
- Kiro feature:
- Problem:
- How Kiro was used:
- Observable effect:
- Evidence:
- Limitation:
- Human review: NOT_REVIEWED

## 2. 製品開発のEvidence
pre-product baseline（tag `kiroween-pre-product-baseline`）より後の作業を記録する。
製品実装（コード）は2026-11-02にTask A Core-1の範囲だけ実装した（IMPLEMENTATION_REVIEW_APPROVED）。Core-2は未承認。設計フェーズの作業も記録対象。

### Task A設計（Spec作成）
- Date: 2026-11-02
- Development phase: 設計
- Kiro feature: Specs（`.kiro/specs/01-contracts-pure-verifier/` の requirements.md / design.md / tasks.md）、Steering（`10-engine-verifier.md`、`01-boundaries.md`）、Skill（`phantom-quality-workflow` のfour-cell手順を参照）
- Problem: 判定の意味（何をPASSにしないか）が、Runner・Generator・UIの実装より前に固定されていないと、後工程で基準が緩むおそれがあった。
- How Kiro was used: Kiroのagentが、baselineの受入試験・契約・理由コードを読み、Spec 3ファイルに構造化した。9契約を7項目で、R-01〜R-10とE-01〜E-03を設計要素に対応づける表を作った。判断が確定しない点をopen questionとして分離した。
- Observable effect: 観測できた事実のみ。(1) Spec 3ファイルが作成された。(2) 設計文書に14件のopen questionが分離して記録された。(3) 追跡表が13件の受入ID（R-01〜R-10、E-01〜E-03）をカバーした。(4) 既存の理由コード20個を維持し、追加提案3件を理由つきで分けた。品質が向上したかどうかは、まだ結果が無いため判断しない。
- Evidence: `.kiro/specs/01-contracts-pure-verifier/`（コミット後にコミットIDを追記する）。
- 追記（改訂1）: 初版の記述は初版時点の事実として残す。改訂後の内容は次のエントリを参照。
- Limitation: 人間レビュー前の草案である。Specsが設計品質や実装結果を改善したかは未検証。比較対象（Specsなしの進め方）は取っていない。
- Human review: NOT_REVIEWED

### Task A設計 改訂1（Critical Design Reviewの反映）
- Date: 2026-11-02
- Development phase: 設計
- Kiro feature: Specs（同じ3ファイルの改訂）
- Problem: 人間のCritical Design Reviewで、初版Specの意味上の問題が指摘された。主なものは、来歴クラス `AUTH` が真正性を過大に表すこと、候補の由来とEvidenceの種別が一つの分類に混ざっていたこと、healthyな型相違をUNVERIFIEDにしていたこと、engagementが無いだけで `target_was_mocked` を出す設計だったこと、P1の導出をCandidateの申告で示しうる余地があったこと、私的な観測とレポートの境界が無かったこと。
- How Kiro was used: 人間の決定（OQ-01〜14）と意味修正5件を、Kiroのagentがrequirements.md / design.md / tasks.mdに反映した。決定ごとに反映箇所を対応表にした。
- Observable effect: 観測できた事実のみ。(1) open question 14件が、人間の決定として設計に反映された。(2) 来歴クラスを `runner_recorded / claim / absent` に置き換え、統合分類を4つの独立した分類に分けた。(3) 理由コードの登録簿が20個から24個になった（既存20個は変更していない）。(4) 受入IDが `TA-ACC-01〜09` から `TA-ACC-10〜21` の追加で21件になった。(5) 改訂中に新しい論点7件（RQ-01〜07）が見つかり、未決として分離した。これらの指摘は人間のレビューから来たもので、Specs自体が見つけたものではない。品質が向上したかどうかは判断しない。
- Evidence: `.kiro/specs/01-contracts-pure-verifier/`（design.md §0 改訂記録、§9）。コミットは再レビュー後。
- Limitation: 改訂の内容は再レビュー前である。初版の問題は人間のレビューで見つかった。Kiroの機能がその発見に寄与したとは記録していない。比較対象は取っていない。
- Human review: NOT_REVIEWED

### Task A設計 改訂2（Final Design Reviewの反映）
- Date: 2026-11-02
- Development phase: 設計
- Kiro feature: Specs（同じ3ファイルの改訂）
- Problem: 人間のFinal Design Reviewで、改訂1の残りの論点7件（RQ-01〜07）が決定され、追加の意味修正4件が指示された。指示の対象は、代表値を使う判定方式、artifactの違いだけでmockと判定する余地、engagement=falseの扱い、Task Aが観測していない独立性を出力しうる余地、`verifier_integrity_failure` の範囲、VerificationReportを直接公開しうる構造など。
- How Kiro was used: 人間の決定と修正指示を、Kiroのagentがrequirements.md / design.md / tasks.mdに反映した。決定ごとに反映箇所の対応表を作った（design.md §9.2）。
- Observable effect: 観測できた事実のみ。(1) RQ-01〜07が人間の決定として設計に反映された。(2) 理由コードの登録簿が24個から26個になった（既存20個は変更していない）。(3) 受入IDが `TA-ACC-22〜34` の追加で34件になった。(4) 共有の境界artifactとしてPublic Verification Summaryを定義した。(5) 改訂中に新しい論点6件（FQ-01〜06）を未決として分離した。指摘と決定は人間のレビューから来たもので、Specs自体が見つけたものではない。品質が向上したかどうかは判断しない。
- Evidence: `.kiro/specs/01-contracts-pure-verifier/`（design.md §0 改訂記録、§9）。コミットは再レビュー後。
- Limitation: 改訂の内容は再レビュー前である。決定の正しさは、実装と試験の前には確認できない。比較対象は取っていない。
- Human review: NOT_REVIEWED

### Task A設計 改訂3（Design Closure）
- Date: 2026-11-02
- Development phase: 設計
- Kiro feature: Specs（同じ3ファイルの改訂）
- Problem: 人間の最終レビューで、改訂2の残りの論点6件（FQ-01〜06）が決定され、blockingな意味修正2件が指示された。1件目は、RunRecordが全セルにCandidate digestを要求していたこと。2件目は、軸1・軸2の対応関係（許容誤差を含む）を軸3のUNCHANGED判定にそのまま使っていたことで、対応関係の許容誤差が広いと変更前後の差が消えうる設計だった。
- How Kiro was used: 人間の決定と修正指示を、Kiroのagentがrequirements.md / design.md / tasks.mdに反映した。指示を具体化するために設計者が置いた判断5件（D-01〜05）を、決定とは分けて記録した（design.md §9.4）。
- Observable effect: 観測できた事実のみ。(1) FQ-01〜06がCLOSEDとして記録され、design.mdに未解決のopen questionが無い状態になった。(2) RunRecordのbindingがセル種別ごとの表になった。(3) 観測項目に、correspondenceRelationとは別にdeltaPolicy（4種類の閉じた集合）が加わった。(4) detailが5個に確定し、理由コードは26個のまま。(5) 受入IDが `TA-ACC-35〜44` の追加で44件になった。指摘と決定は人間のレビューから来たもので、Specs自体が見つけたものではない。品質が向上したかどうかは判断しない。
- Evidence: `.kiro/specs/01-contracts-pure-verifier/`（design.md §0 改訂記録、§9.3〜9.5）。commit `docs: approve Task A verifier design`。
- Limitation: D-01〜05は設計者が置いた判断で、人間がレビューで承認した。人間の承認は設計の承認であり、実装・試験は行っていない（Implementation: NOT_AUTHORIZED、Synthetic acceptance tests: NOT_RUN、Product verification: NOT_RUN）。設計の正しさは、実装と試験の前には確認できない。比較対象は取っていない。
- Human review: APPROVED（2026-11-02、Task A Design Closureレビュー）

### Task A Core-1 実装（契約の型・純粋な検証・登録簿・digest）
- Date: 2026-11-02
- Development phase: 実装 / テスト
- Kiro feature: Specs（`.kiro/specs/01-contracts-pure-verifier/` の requirements.md / design.md を実装の出典として参照）、Workspace rules（`00-product`、`01-boundaries`）
- Problem: 人間がTask A Core-1だけを限定承認した（scope `TASK_A_CORE_1_ONLY`）。Pure Verifier本体（A1〜A4、overall verdict、S3の値の一致）に進まずに、契約の閉じた集合とdigest仕様を実装する必要があった。
- How Kiro was used: Kiroのagentが、design.md §2.6・§4.1・§4.7・§5.3・§7とrequirements.md §3を読み、閉じた集合（26理由コード、5 detail、correspondenceRelation、deltaPolicy、observableTypeとの組合せ、セル種別ごとのbinding）を `packages/verifier-core/src/` に写した。各定数のコメントに出典の節を書いた。Specに無いschemaの細部（domainの種類、識別子・版の形式、normalizationの許可リストを空にすること等）は、実装上の判断として最終報告に分けて書いた。
- Observable effect: 観測できた事実のみ。(1) `npm test` で、canonicalizeを使わない試験ファイル5件の111件がpassした。(2) digestの試験ファイル1件は、依存 `canonicalize` が未導入のため読み込みに失敗した（ERR_MODULE_NOT_FOUND、exit 1）。(3) `npm install` は作業環境でregistryの名前解決に失敗し（ENOTFOUND）、依存は導入されていない。workspaceのsandbox設定は `networkAccess: DEFAULT_BLOCKED` だが、失敗の原因がこの設定であることは確認していない。(4) 初回の試験実行でcanonicalize以外の失敗は出ず、試験失敗からの修正は起きていない。Specが生成コードのscopeを制限したかは判断しない（scopeの制限は人間の承認文とprep-policyから来た）。
- Evidence: `packages/verifier-core/`、`prep-policy.json`、`tools/prep/check.mjs`。commitは人間レビュー後。
- Limitation: `npm run typecheck` はtypescript未導入のためexit 127（未実行）。digestの実装とRFC 8785の照合試験は未実行。Steering `10-engine-verifier.md` のfileMatchPatternは `packages/verifier/**` 等で、`packages/verifier-core/**` に一致しない（steeringは変更していない）。比較対象は取っていない。synthetic fixtureの結果は実測Evidenceではない。
- Human review: APPROVED（2026-11-02、Task A Core-1最終人間レビュー）

### Task A Core-1 Implementation Reviewの反映
- Date: 2026-11-02
- Development phase: 実装 / テスト
- Kiro feature: Steering（`10-engine-verifier.md` のfileMatchPattern）、Sandbox（network accessの許可）
- Problem: 人間のImplementation Reviewで、Core-1は未完了と判定された。依存が未導入でdigest試験とtypecheckが未実行だったこと、Design Closureに無い制約（全JSON numberでの安全でない整数の拒否、SemVerの要求、任意scenario等）を実装が加えていたこと、steering `10-engine-verifier.md` が `packages/verifier-core/**` に一致しないことが指摘された。
- How Kiro was used: 人間がsandboxで `registry.npmjs.org` へのnetwork accessを許可した後、Kiroのagentが `npm install` を実行した。人間の指示を実装と試験に反映し、steeringのfileMatchPatternに `packages/verifier-core/**` を追加した。
- Observable effect: 観測できた事実のみ。(1) network accessの許可後、`npm install` がexit 0で完了し、`package-lock.json` が生成された（前回はENOTFOUND）。(2) digest試験16件がERR_MODULE_NOT_FOUNDではなく実行され、passした。(3) steeringの変更後、agentが `packages/verifier-core/src/policy/repository-policy.ts` を読んだ直後に、`10-engine-verifier` の内容がagentのcontextへ規則として挿入された（変更前の作業中には挿入されていなかった）。(4) 修正の途中で `npm test` が12件fail した（指示で方針を変えた箇所の試験を、まだ更新していなかったため）。試験を新しい方針に合わせて更新した。(5) `npm run typecheck` が試験コードの型エラー1件（TS7053）を検出し、修正後にexit 0になった。指摘は人間のレビューから来たもので、Kiroの機能が見つけたものではない。
- Evidence: `package-lock.json`、`.kiro/steering/10-engine-verifier.md`、`packages/verifier-core/`。commitは人間の再レビュー後。
- Limitation: steeringの挿入は1回の観測で、挿入が判断を変えたかは記録していない。steeringの本文には「準備中に製品ディレクトリを作らない」が残っている（本文は変更していない）。比較対象は取っていない。synthetic fixtureの結果は実測Evidenceではない。
- Human review: APPROVED（2026-11-02、Task A Core-1最終人間レビュー）

### Task A Core-1 completion review（CONDITIONAL_PASS）の反映
- Date: 2026-11-02
- Development phase: 実装
- Kiro feature: Steering（`10-engine-verifier.md`）、Specs（design.md §4.2のaxisとcellの対応）
- Problem: 人間のレビューで、steering本文の「準備中に製品ディレクトリを作らない」がphase `task-a-core-1` と矛盾すること、試行数lintが4セル全てに一律で3試行以上を要求していることが指摘された。
- How Kiro was used: steering本文をphaseに応じた記述に変えた（本文に `TASK_A_CORE_1_ONLY` と `packages/verifier-core/**` を記載）。試行数lintの修正前に、agentがdesign.md §4.2と§4.8、契約schemaのcontrol宣言を確認した。
- Observable effect: 観測できた事実のみ。(1) design.md §4.2はA4のセルを「対照を実行した参照側・分身側のセル」としか定めておらず、契約schemaのcontrol宣言（controlId・kind・scenarioId）にもセルの情報が無いことを確認した。人間の指示（導出できなければ意味を追加せず停止する）に従い、試行数lintは変更せずに止めた。(2) 既存の記録との関係: steeringのcontextへの挿入（pattern修正後に `packages/verifier-core/**` のファイルを読んだ直後）と、typecheckによるTS7053の検出は、前のエントリに記録済み。TS7053は製品コードではなく試験コード（`test/artifacts.test.ts`）の型エラーで、修正したのも試験コードだった。
- Evidence: `.kiro/steering/10-engine-verifier.md`、`packages/verifier-core/README.md`（限界）。commitは人間の再レビュー後。
- Limitation: steering本文の変更後、その内容が再びcontextに挿入されたかは、この作業の中では確認していない。比較対象は取っていない。
- Human review: APPROVED（2026-11-02、Task A Core-1最終人間レビュー）

### A4 requiredCellsの補足決定（HD-A4-01）の反映
- Date: 2026-11-02
- Development phase: 設計 / 実装 / テスト
- Kiro feature: Specs（requirements.md / design.md / tasks.md の更新）
- Problem: 前回、agentはA4が評価するセルを契約schemaから一意に導けないとして、試行数lintの修正を止めた。人間がその点を補足決定HD-A4-01として決めた。
- How Kiro was used: Kiroのagentが、人間の決定をSpec 3ファイルに「Human Decision: APPROVED」として書き、`evaluationPairs` のschema、`deriveRequiredCells`、試行数lintを実装し、Case A〜Gの試験を追加した。
- Observable effect: 観測できた事実のみ。(1) 人間の決定の後、Case A〜Gの試験を追加し、全てpassした。`npm test` は145件全てpassした（前回は136件）。(2) 停止の判断は、agentが意味を追加しないよう求めた人間の指示に従った結果で、決定そのものは人間が行った。品質が向上したかどうかは判断しない。
- Evidence: `.kiro/specs/01-contracts-pure-verifier/`（design.md §9.6）、`packages/verifier-core/src/validation/repro-contract.ts`、`packages/verifier-core/test/repro-contract.test.ts`。commitは人間の再レビュー後。
- Limitation: A4の組ごとの評価、集約、requiredCellsごとのengagement観測の検査はCore-2の範囲で、未実装。synthetic fixtureの結果は実測Evidenceではない。比較対象は取っていない。
- Human review: APPROVED（2026-11-02、Task A Core-1最終人間レビュー）

### Task A Core-2 Stage 1（S0〜S7 Gate Layer）の実装
- Date: 2026-11-02
- Development phase: 設計 / 実装 / テスト
- Kiro feature: Specs（requirements.md / design.md / tasks.md の更新）、Steering（`10-engine-verifier.md` の現在のscopeの記述を更新）
- Problem: Core-2 Stage 1の最初の指示は、§13の途中で切れていた。またGate Layerには、Design Closureと既存schemaから意味を一意に決められない点（予約path、VerificationInputの形とS2の期待値、policy digestの対象、入力スナップショットの比較対象、写像不能の判定材料、mockの積極的Evidenceとreference_unavailableの表し方、対象artifactの期待値、reportの整合検査の範囲）があった。
- How Kiro was used: Kiroのagentは実装に入る前に止まり、指示の欠落と未決の7点を、最小限の案とともに人間へ質問した。人間がHD-G-01〜10を決定した後、agentがその範囲だけをSpec 3ファイルと `packages/verifier-core/src/gates/` に実装し、試験を追加した。
- Observable effect: 観測できた事実のみ。(1) 実装前に停止し、ファイルを変更せずに質問した。(2) 人間の決定によって、agentの案のうち2点が変わった。入力スナップショットは、ProjectRequestとreferenceSnapshotDigestの比較ではなく、Candidateに新設した `sourceInputSnapshotDigest` との比較になった。写像不能は、Runnerの `failed` からの推論ではなく、新設の `mappingStatus` で表すことになった。予約pathは、案にあった一般的な前置きではなく `.phantom-repro/` 配下だけになった。(3) Gate Layerの試験46件を追加し、初回の実行で全てpassした。この回の作業では、試験やtypecheckが不具合を検出して修正した事例は起きていない。(4) `npm test` は191件全てpass、typecheckはexit 0。
- Evidence: `packages/verifier-core/src/gates/`、`packages/verifier-core/test/gates.test.ts`、design.md §9.7。commitは人間のレビュー後。
- Limitation: Gate Layerは軸の判定もoverall verdictも作らない。参照の試行間の安定性は未実装。この回の作業中にsteeringがcontextへ挿入されたかは確認していない。試験は全てsynthetic fixtureで、実測Evidenceではない。品質が向上したかどうかは判断しない。比較対象は取っていない。
- Human review: NOT_REVIEWED

### Gate Layerの人間レビュー（CONDITIONAL_PASS）の反映
- Date: 2026-11-02
- Development phase: 実装 / テスト
- Kiro feature: Specs（design.md §9.7 に HD-G-11〜19 を記録）
- Problem: 人間のレビューで、Gate Layerの理由コードの割り当て4点（承認の欠落、`runner_error`、detail無しの `unsupported_runtime`、未知のscenarioの黙った無視）と、security policy 2点（S1の大文字小文字の別名、参照セルの置換Evidence）が変更された。Verifierの版と、S0/S4の振り分けの完全性の確認も指示された。
- How Kiro was used: Kiroのagentが、人間の決定をGate Layerのコード・試験・Spec・READMEに反映した。
- Observable effect: 観測できた事実のみ。(1) S1の比較をASCIIの大文字小文字で同一視するよう変えた後、既存の試験1件が失敗した。その試験は `.Phantom-Repro/verifier/x` を保護対象外と期待していたため、人間の決定に合わせて期待を改めた。(2) S0/S4の振り分けの完全性を確かめる試験は、最初の2回の実行で失敗した。原因は、試験がソースから規則名を取り出すときに、規則でない文字列（`string`、`integer_string`、`x`）も拾っていたこと。試験側の除外を直した。製品コードの振り分け表に漏れは見つからなかった。(3) `npm test` は202件全てpass、typecheckはexit 0。
- Evidence: `packages/verifier-core/src/gates/`、`packages/verifier-core/test/gates.test.ts`、design.md §9.7。commit `feat: add Task A verifier gate layer`。
- Limitation: 変更は人間のレビューの指示によるもので、Kiroの機能が見つけたものではない。試験は全てsynthetic fixtureで、実測Evidenceではない。Gate Layerは軸の判定もoverall verdictも作らない。比較対象は取っていない。
- Human review: NOT_REVIEWED

### Task A Core-2 Stage 2（A1・A2 correspondence）の実装
- Date: 2026-11-02
- Development phase: 実装 / テスト
- Kiro feature: Specs（design.md §4.1・§4.5・§4.6・§4.9 を実装の出典として参照し、§9.8 に実装上の判断を記録）、Steering（`10-engine-verifier.md` の現在のscopeの記述を更新）
- Problem: 人間がA1・A2だけを承認した。A3・A4・overall verdictに進まずに、全組合せの比較と参照の安定性を実装する必要があった。
- How Kiro was used: Kiroのagentが、関係の評価、参照の安定性、全組合せの比較、軸内の集約を `packages/verifier-core/src/correspondence/` に実装し、段階ごとに試験を実行した（関係の評価 → A1・A2 → 全体の回帰試験）。
- Observable effect: 観測できた事実のみ。(1) 宣言されたどの同値類にも属さない値の扱いは、design.md §4.1 の値の比較の表（参照側はdomain外、分身側はFAIL）に従って決めた。この扱いは、その後の人間のレビュー（CONDITIONAL_PASS）で修正が必要と判断され、HD-S3-01（完全一致を先に判定し、類への所属をdomainの一部としない）に置き換えられた（Stage 3で反映）。(2) A1・A2の試験のうち1件（単調性）が初回に失敗した。原因は試験側で、片方の軸だけに関わるデータを壊したのに両方の軸が非PASSになると期待していた。試験を、壊したデータに依存する軸だけを確かめる形に直した。製品コードは変えていない。(3) 確認のため、agentが全組合せの比較を一時的に「分身の最初の試行だけ」に置き換えたところ、試験5件が失敗した。元のコードに戻し、全てpassすることを確かめた。これは意図的に行った確認で、実装中に近道が入り込んだ事例ではない。(4) 関係の評価の試験7件は初回でpassした。typecheckはこの回、エラーを出していない。(5) `npm test` は232件全てpass。
- Evidence: `packages/verifier-core/src/correspondence/`、`packages/verifier-core/test/correspondence.test.ts`、`packages/verifier-core/test/relations.test.ts`、design.md §9.8。
- Limitation: A1・A2の結果は私的な検証状態で、軸の判定の合成・overall verdict・VerificationReportは作らない。前提のgateがCLEARでない軸は NOT_EVALUATED のままで、軸の判定への写しは未承認の段階に残している。試験は全てsynthetic fixtureで、実測Evidenceではない。この回の作業中にsteeringがcontextへ挿入されたかは確認していない。比較対象は取っていない。
- Human review: APPROVED（2026-11-02、Stage 2の人間レビュー。ENUMの扱いはHD-S3-01で修正済み）

### Task A Core-2 Stage 3（ENUMの修正、A3 delta、A4 control）の実装
- Date: 2026-11-02
- Development phase: 実装 / テスト
- Kiro feature: Specs（design.md §4.7・§4.8・HD-A4-01 を実装の出典として参照し、§9.9 に決定と実装上の判断を記録）、Steering（`10-engine-verifier.md` の現在のscopeの記述を更新）
- Problem: 人間のStage 2レビューで、ENUM_EQUIVALENCEの扱いの修正（HD-S3-01）が指示された。あわせてA3とA4の実装が承認された。
- How Kiro was used: Kiroのagentが、Stage A（ENUMの修正）→ Stage B（A3）→ Stage C（A4）→ Stage D（全体の回帰試験）の順に実装し、各段階で対象の試験を通してから次へ進んだ。
- Observable effect: 観測できた事実のみ。(1) HD-S3-01の反映後、Stage 2の試験のうちENUMに関わる期待（類に属さない値をdomain外とする期待）を人間の決定に合わせて改めた。(2) A3の分類は design.md §4.7 の表に従って実装した。(3) A3とA4の対象の試験は、それぞれ初回の実行でpassした。(4) 確認のため、A3の全組の分類を一時的に「最初の組だけ」に置き換えたところ、試験2件が失敗した。元に戻してpassを確かめた。意図的に行った確認で、実装中に近道が入り込んだ事例ではない。(5) A4の最初の実装では、Gateが報告したengagementの問題でA4全体を NOT_EVALUATED にしていた。agentが指示C4を読み直し、Gateの理由とdetailを写してUNVERIFIEDにする形に製品コードを直した。そのセルを使う組は比較しないようにもした。(6) 全体の回帰試験で、試験1件が失敗した。原因は試験側で、結果のJSONに "VerificationReport" という語が無いことを確かめる検査が、限界の説明文にも当たっていた。キーと値だけを確かめる形に試験を直した。(7) typecheckはこの回、エラーを出していない。(8) 指示B6の「参照のdeltaと分身のdeltaを許容誤差で直接比べる」という表現と design.md §4.7 の分類による比較の意味が食い違ったため、agentは全ての検査がpassした状態でcommitせずに停止し、人間に判断を求めた。(9) 人間のレビューで、design.md §4.7 を正とする決定（HD-S3-02）が出た。あわせて、agentが置いていた「差と上限がともにoverflowしたら分類不能・関係不成立」とする実装判断（S3-IMPL-01）は採用されず、overflowに依存しない正確な比較（HD-S3-03）に変わった。A4でengagementに問題があるセルの組を比べない判断は、人間の決定（HD-S3-04）として承認された。(10) HD-S3-03の実装後、追加した試験（overflowする差、境界、対称性、正確な有理数演算との照合）と既存の試験は、初回の実行で全てpassした。この回、試験やtypecheckが製品コードの不具合を検出した事例は起きていない。(11) `npm test` は全てpass（件数は最終の検査を参照）。
- Evidence: `packages/verifier-core/src/delta/`、`packages/verifier-core/src/control/`、`packages/verifier-core/src/axis-layer.ts`、`packages/verifier-core/test/delta.test.ts`、`packages/verifier-core/test/control.test.ts`、design.md §9.9。
- Limitation: 軸ごとの結果だけで、overall verdict・VerificationReportは作らない。NUMERIC_DELTA_TOLERANCEは変化の分類の対応だけを保証し、変化量の対応は保証しない（HD-S3-02）。試験は全てsynthetic fixtureで、実測Evidenceではない。この回の作業中にsteeringがcontextへ挿入されたかは確認していない。比較対象は取っていない。
- Human review: APPROVED（2026-11-02、Stage 3の人間レビュー。commit `ac2e21fec807d9b866bdbd7bf96d4ac1b6e9fa53`）

### Task A Finalization（gate→軸、overall verdict、VerificationReport、checkVersion、F1〜F20、TA-ACC最終評価）
- Date: 2026-11-02
- Development phase: 実装 / テスト / 受入評価
- Kiro feature: Specs（design.md §4.2・§4.4・§5・§6を実装の出典とし、§9.10に決定と実装上の判断、tasks.md §4.5にTA-ACC-01〜45の評価を記録）、Steering（`10-engine-verifier.md` の現在のscopeの記述を更新）
- Problem: 人間がTask Aの最終段階（scope `TASK_A_FINALIZATION_ONLY`）を承認した。受入条件を緩めずに、Gateと軸の結果からoverall verdictと純粋なVerificationReportを作り、TA-ACC-01〜45を要件の文に照らして評価する必要があった。
- How Kiro was used: Kiroのagentが、E1（checkVersion、policy v2、版0.4.0、承認の記録）→ E2・E3（gate→軸、overall）→ E4（report）→ E5（F1〜F20）→ E6（受入試験とTA-ACCの評価）の順に実装・試験した。作業の途中でchatのcontextが要約され、要約から作業を再開した。
- Observable effect: 観測できた事実のみ。(1) 偽候補F1〜F20は期待結果を先に固定して登録し、初回の実行で全て期待どおりだった。(2) 受入試験TA-ACC-14が、製品コードの誤りを検出した: P1のcandidateDigestが一致しない記録で、S3の `evidence_binding_mismatch`（UNVERIFIED）に加えてS7が `change_mismatch`（FAIL）を出し、overallがUNVERIFIEDではなくFAILになっていた。S7がS3で結び付かない記録を飛ばすように直し（HD-F-04）、回帰試験を加えた。(3) その修正の最初の版で、agentがfindingのフィールド名を誤って書き（`references`、正しくは `evidenceReferences`）、試験の実行で `TypeError` が出た。直して全てpassした。(4) 受入試験TA-ACC-26/27が初回に失敗した。原因は試験側で、-0と安全でない整数を含む記録をfixtureの封印（digestの計算）に通していたため、試験の組み立ての段階で例外になった。封印せずに古いdigestのまま渡す形に直した。期待結果（UNVERIFIED、`artifact_invalid`）は変えていない。(5) reportの試験2件が初回に失敗した。原因はいずれも試験側（正規表現が "runtimeProfileDigest" にも当たった、PASSのつもりで作った変更が実際はFAILの入力だった）。(6) policyVersionを'2'にしたため、Gate Layerの試験1件の期待値を更新した。(7) TA-ACC-17の受入試験を、期待結果（非PASS）を先に書いて追加し、初回でpassした。(8) TA-ACC-07の評価で、要件の文（モードの限定なし）とdesign.md §4.1の実装範囲（不具合モードだけ）の食い違いを見つけた。change_comparisonモードでメッセージだけの契約がPASSになることを試験で確かめ、TA-ACC-07をFAILとして記録した（OQ-F-01）。agentはcommitせずに停止し、人間に判断を求めた。(9) この時点で `npm test` は338件全てpass、typecheckはエラー無し、準備の検査（`check.mjs`、`check.test.mjs` 40件、`ci.mjs`）は全て成功。
- Observable effect（人間レビュー CONDITIONAL_PASS の後）: 観測できた事実のみ。(10) 人間のレビューで、OQ-F-01は全モードへの適用（選択肢(a)）に決まった。agentはS4の契約lintを、必須の観測項目が全て例外メッセージの契約をモードにかかわらず拒否する形に変え、Case 1〜5の試験を期待結果を先に書いて追加した。初回の実行で全てpassした。(11) TA-ACC-27の文言（「範囲外の整数をJSON numberで持つartifactは不正」）と、承認済みの数値の方針（正確な整数の意味を持つfieldだけに適用）が曖昧であることを確認し、人間の決定（HD-F-07）に従って文言を明確にし、試験を加えた。初回の実行でpassした。(12) HD-F-04の修正を一時的に外すと、回帰試験2件（acceptance「TA-ACC-14 / 36」、gates「S7 skips RunRecords…」）が失敗することを確かめ、元に戻してpassを確かめた。(13) tasks 4.4のbaselineとの追跡を作成した。R-01〜R-10・E-01〜E-03は、PASS 3、PARTIAL 9、NOT_RUN 1、FAIL 0。(14) TA-ACC-01〜45を再評価し、PASS 45、FAIL 0。(15) commit `03ec439c041afd8550b0e35d4e8212e5e64471ae` の前の最終の検査で、`npm test` は343件全てpass（synthetic）、typecheckはエラー無し、準備の検査は全て成功。
- Evidence: `packages/verifier-core/src/finalize/`、`packages/verifier-core/src/report/`、`packages/verifier-core/src/gates/run-gates.ts`、`packages/verifier-core/src/gates/s7-establishment.ts`、`packages/verifier-core/src/validation/repro-contract.ts`、`packages/verifier-core/test/{finalize,report,adversarial,acceptance,repro-contract}.test.ts`、`packages/verifier-core/test/support/adversarial-fixtures.ts`、design.md §9.10、tasks.md §4.4〜4.6。
- Limitation: 全ての試験はsynthetic fixtureで、実測Evidenceではない。Runnerは無く、Public Summaryは生成しない（境界の検査だけ）。F1〜F20は合成の入力で、実在の偽候補の実行ではない。製品の安全性、実環境での正しさ、Runnerによる隔離、measured verification、実在の不具合の再現は主張しない。この回の作業中にsteeringがcontextへ挿入されたかは確認していない。比較対象は取っていない。
- Human review: APPROVED（2026-11-02、Task A Pure Verifierの最終人間レビュー PASS。承認の対象は観測事実の記録だけ）

### B1 Isolation Proof Final Human Gate
- Date: 2026-11-04
- Development phase: B1 Isolation Proof / Final Human Review
- Kiro feature: Specs（`.kiro/specs/02-isolated-runner-evidence/`）/ 実装の補助 / 試験の生成
- Problem: B1のactual backendのAcceptanceとremediationが完了し、最終的な採用の判断が必要だった。
- How Kiro was used: B1のharness、remediation、回帰試験、sanitizedなEvidenceの保存を補助した。
- Observable effect: 観測できた事実のみ。(1) 評価可能なactual runを3回保存した。(2) 最後のrun（harness `726ecf5fbdc8d403de7ebc71ca830adbf42ef8df`）で、TB-ACC-01〜10、27、32がPASS。(3) B1-C / D / F / GがPASS。(4) TB-ACC-03は3回ともprimary FAIL / fallback PASSで、Evidenceにより `FRESH_VM_PER_TRIAL` が選ばれた。(5) GitHub Actions: Product 357/357、B1 109/109、fail 0、skip 0。
- Evidence: `docs/evidence/b1/history/`、commit `e85781b466ae4c6be64dd1362cdabbec229be477`。
- Limitation: `outer_host_loopback_block_not_available_on_lima_2_2_1`。Measured Verification: DISABLED。B2: NOT_AUTHORIZED。製品の安全性や、実在の不具合の再現は主張しない。
- Human review: APPROVED_WITH_LIMITATIONS（2026-11-04、B1 Final Human Gate。actual Lima probeの実行、Evidenceの監査、最終的な判断は人間が行った。Kiroは承認していない）

### B2 Entry Closure PREP（Node.js runtime pin、engagement tracerの比較、資源のpolicyの測定の準備）
- Date: 2026-11-04
- Development phase: B2 Entry Closure / PREP（phase `task-b-b2-entry-closure`、scope `TASK_B_B2_ENTRY_CLOSURE_ONLY`。Actual Host Probe: NOT_AUTHORIZED）
- Kiro feature: Specs（`.kiro/specs/02-isolated-runner-evidence/` の design.md §16.4・tasks.md §2B）、Steering（`00-product`・`01-boundaries` の承認の境界）、実装の補助、試験の生成
- Problem: B2の実装の前に、Node.jsのruntime pin、engagementのtracerの方式、資源の値の3つが実測で決まっていなかった。実測は利用者のTerminalで行うため、実測の前に、fail-closedのharnessと、合成の試験と、Evidenceの境界が必要だった。
- How Kiro was used: Kiroのagentが、prep-policyの承認の範囲を確かめたうえで、`tools/b2-entry/`（bootstrap・実測のscript、guestのcontroller、Python 3 + ctypesのfanotify / inotifyのlistener、fixture、分類とsanitizer）と `docs/evidence/b2-entry/`（README、summaryのschema）と試験を作った。B1のbackendと実行単位の関数は変えずに読み込んだ。Node.jsのSHA-256の候補は、公式のSHASUMS256.txtをweb fetchで読んで記録した（archiveは取得していない）。
- Observable effect: 観測できた事実のみ。(1) `npm run test:b2-entry` の試験はEC-ACC-01〜18に対応し、commitの前の検査で45件全てpass（skip 0、このmachineのpython3で構文とevent layoutも確認）。(2) 試験の作成中に、CLIの主moduleの判定（`path.resolve(argv[1]) === fileURLToPath(import.meta.url)`）が、macOSの `/var` → `/private/var` のsymlinkの下では成り立たず、pinの検証とauthorizationの確認が何も出力せずにexit 0で終わること（fail-open）が、bootstrapとrunの試験の失敗で見つかった。realpathで比べる形に直し、shell側も正確な出力（`B2E_PIN_VALID`、`SCOPE_OK`）を要求するようにした。(3) sanitizerの試験で、測定のcheckに16桁の数字が閉じたtokenとして通ってしまうことが見つかり、整数の上限か非数値のtokenだけを許す形に直した。(4) commitの前の検査で、既存のregressionは `npm test` 357件pass、`npm run test:b1` 109件中107件pass・skip 2（Sandboxの中の実socketの試験）、typecheckはエラー無し、`PREP_STATIC_OK checks=95`、prep checkerの試験56件pass、`PREP_CI_ENTRY_OK`。
- Evidence: `tools/b2-entry/`、`docs/evidence/b2-entry/`、design.md §16.4、tasks.md §2B。
- Limitation: 全ての試験は合成で、実測ではない。actual Lima probeは実行していない（未承認）。方式・値は決めていない（`HUMAN_REVIEW_REQUIRED`）。CIへの `test:b2-entry` の追加は範囲の外（未実施）。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。
- Human review: NOT_REVIEWED

### B2 Entry Closure PREP Hardening（Human Review CONDITIONAL_PASS後の6点）
- Date: 2026-11-04
- Development phase: B2 Entry Closure / PREP Hardening（phase `task-b-b2-entry-closure`、scope `TASK_B_B2_ENTRY_CLOSURE_ONLY`。Actual Host Probe: NOT_AUTHORIZED）
- Kiro feature: Specs（design.md §16.4・tasks.md §2B）、実装の補助、試験の生成
- Problem: Human ReviewがPREPを CONDITIONAL_PASS とし、Actual Host Probeの承認の前に6点のhardeningを求めた。
- How Kiro was used: Kiroのagentが、(1) `.github/workflows/verify.yml` に `npm run test:b2-entry`（既に承認済みの `b2_entry_acceptance_tests`。network・Lima・VMなし）を追加、(2) `tools/b2-entry/lib/authorization.mjs` を `prep-policy.json` との完全一致判定（phase・scope・basis・allowed 6件・denied 19件を要素と順序まで）に変更しsubset判定を廃止、(3) `bootstrap-node.sh` にもHuman Gate（flag → 完全一致scope → workspace clean → offline pin検証 → private作成 → network）を追加、(4) `tools/b2-entry/lib/trial-plan.mjs` を単一の真実にして FRESH_VM_PER_TRIAL を `run-entry-probes.sh`・`guest/entry-guest.sh` に反映（trialごとに使い捨てVM、全削除確認が必須）、(5) `guest/fanotify_probe.py` を `FAN_REPORT_PIDFD` 対応にしpidfd生存確認からlineageを決め、PIDFD不可なら authoritative candidate を NO に、(6) path_shadowのprecondition blockedを `NOT_MEASURED` としてsanitizerで耐性に数えない。
- Observable effect: 観測できた事実のみ。(1) `npm run test:b2-entry` はEC-ACC-01〜24に対応し、commitの前の検査で50件全てpass（skip 0）。(2) actualのtrial VM数は `node tools/b2-entry/lib/trial-plan.mjs` で94（strace 17・fanotify 17・inotify 13・resource 47）。(3) 既存のregressionは `npm test` 357件pass、`npm run test:b1` 109件中107件pass・skip 2、typecheckエラー無し、`PREP_STATIC_OK checks=95`、prep checker 56件pass、`PREP_CI_ENTRY_OK`、`git diff --check` clean、host scriptの `bash -n` OK。(4) B2 Entryの作業中に、B1の `tools/b1/lib/lima-config-check.mjs` にも同じrealpathのmain-module判定（fail-openになりうる）が残ることを確認した（`B1_LATENT_PORTABILITY_DEFECT_DISCOVERED`、`B1_ACCEPTANCE_IMPACT = NOT_ESTABLISHED`）。B1 codeは変更禁止のため、follow-upとして記録しただけで修正していない。
- Evidence: `.github/workflows/verify.yml`、`tools/b2-entry/`、`docs/evidence/b2-entry/`、design.md §16.4、tasks.md §2B、commit `fix: harden B2 entry closure preflight`。
- Limitation: 全ての試験は合成で、実測ではない。actual Lima probeは実行していない（未承認）。方式・値は決めていない（`HUMAN_REVIEW_REQUIRED`）。Node.js pinの `.asc` PGP検証は `NOT_PERFORMED`。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。KiroがActual Host Probeやそのhardeningを承認したわけではない。
- Human review: NOT_REVIEWED

### B2 Entry Closure Actual Gate Hardening（Independent Human Review CONDITIONAL_PASS 92/100後の3点）
- Date: 2026-11-04
- Development phase: B2 Entry Closure / PREP Hardening（phase `task-b-b2-entry-closure`、scope `TASK_B_B2_ENTRY_CLOSURE_ONLY`。Actual Host Probe: NOT_AUTHORIZED）
- Kiro feature: Specs（design.md §16.4・tasks.md §2B）、実装の補助、試験の生成
- Problem: Independent Human Reviewが、Actual Host Probeの承認の前に閉じる3点を指摘した。(1) trialのVM削除が確認できなくても次のtrialへ進み、全trialの後にFAILしていた。(2) B1のLima config checkerの出力が0行なら `CONFIG_OK=YES` のまま残りうる。(3) Human Authorizationが監査済みのcommitに結び付いておらず、Human Reviewの後に別のcleanなcommitへ移っても実行できた。
- How Kiro was used: Kiroのagentが、(1) trialのloopを `tools/b2-entry/lib/host.sh` の `b2e_run_trials` に移し、`DELETED` 以外で即 `B2E_BLOCKED`、EXITの `b2e_cleanup_trial_vms` で再試行、(2) `tools/b2-entry/lib/lima-config-verify.mjs` を作りB1の `checkLimaConfig`・`CONFIG_CHECKS` を関数として呼んで12件の完全な集合と全YESだけを `B2E_LIMA_CONFIG_OK` に、(3) 両scriptに `--authorized-commit <40文字のSHA>` とHEADの一致のgateを追加し、Node manifest・`run.json`・sanitizer・sanitized summaryに `authorizedHarnessCommit` を通した。B1 code・`prep-policy.json`・`tools/prep/`・`packages/`・CI workflowは変更していない。
- Observable effect: 観測できた事実のみ。(1) `npm run test:b2-entry` はEC-ACC-01〜27に対応し、commitの前の検査で69件全てpass（skip 0）。EC-ACC-25はlimactlのstubと実際のB1の削除確認で、削除の失敗・`VERIFY_ERROR`・`LEFTOVER`・途中のtrialでの失敗・cleanupの再試行の成功と失敗を確かめた。(2) actualのtrial VM数は変わらず94（strace 17・fanotify 17・inotify 13・resource 47）。(3) 既存のregressionは `npm test` 357件pass、`npm run test:b1` 109件中107件pass・skip 2（このmachine）、typecheckエラー無し、`PREP_STATIC_OK checks=95`、prep checker 56件pass、`PREP_CI_ENTRY_OK`、`git diff --check` clean、host scriptとguest controllerの `bash -n` OK。
- Evidence: `tools/b2-entry/`、`docs/evidence/b2-entry/`、design.md §16.4、tasks.md §2B（B2E.8a）、commit `fix: close B2 entry actual gate blockers`。
- Limitation: 全ての試験は合成で、実測ではない。actual Lima VM・Node.jsの取得・networkは実行していない（未承認）。Node manifestのcommitの照合は、run-entryの全体を実行できない（B1のassetが無い）ため、helperの単体の試験とscriptの中の順序の静的な試験で確かめた。B1の `lima-config-check.mjs` のmain-module判定の問題そのものは修正していない（B1の変更は禁止）。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。KiroがActual Host Probeを承認したわけではない。
- Human review: NOT_REVIEWED

### B2 Entry Closure 初回Actual Host ProbeのEvidenceの保存
- Date: 2026-11-04
- Development phase: B2 Entry Closure / 初回Actual Host Probe（phase `task-b-b2-entry-closure`、scope `TASK_B_B2_ENTRY_CLOSURE_ONLY`）
- Kiro feature: Specs（tasks.md §2B）、Evidenceの保存の補助
- Problem: 利用者がTerminalで実行した初回のactual run（runId `b2e-20261104T065235Z-83987`、harness `6530a70`）のsanitized summaryを、Human Reviewの判定と一緒に書き換えられない形で残す必要があった。
- How Kiro was used: Kiroのagentが、`docs/evidence/b2-entry/b2-entry-summary.{json,md}` のSHA256が人間の示した値と一致することを確かめ、`docs/evidence/b2-entry/history/2026-11-04-run-b2e-20261104T065235Z-83987-harness-6530a70/` へbyte-identicalな写しを置き、人間の判定を `human-review.md` に記録した。code・raw Evidence・harnessは変更していない。runは再実行していない。
- Observable effect: 観測できた事実のみ。(1) 写しのSHA256は `fe9b23a0…7624c`（json）・`6c479cdb…14f2`（md）で、`cmp` でも元と一致。(2) summaryの内容: 94 trial VM、VM cleanup `ALL_DELETED`、`authorizedHarnessCommit == harnessCommit`、Node.js 26.13.0 `VERIFIED_IN_GUEST`、strace・fanotify `NOT_CANDIDATE`、inotify `SUPPLEMENTAL_ONLY`、observer effect `VERIFY_ERROR`、資源の47 runは全て exitCode 1、採用した資源の値は無い。
- Evidence: `docs/evidence/b2-entry/history/2026-11-04-run-b2e-20261104T065235Z-83987-harness-6530a70/`、tasks.md §2B、commit `docs: preserve first B2 entry actual probe evidence`。
- Limitation: 判定（EC-01 PASS / CLOSED、EC-02・EC-03 REWORK_REQUIRED、B2 Entry Closure NOT_ACCEPTED）は人間のもので、Kiroが決めたものではない。runの結果をPASSにしていない。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。
- Human review: 判定はHuman Reviewによる（このentry自体はNOT_REVIEWED）

### B2 Entry Closure Root Cause Patch（RC-01〜RC-09）
- Date: 2026-11-04
- Development phase: B2 Entry Closure / Root Cause Patch（Root Cause Investigation = PASS、Root Cause Patch = AUTHORIZED_WITH_SCOPE。Full 94-VM rerun・Smoke Probe = NOT_AUTHORIZED）
- Kiro feature: Specs（design.md §16.4・tasks.md §2B）、実装の補助、試験の生成
- Problem: 初回Actual Host Probeの47/47 resource trialとengagementの全fixtureが、harness bundleのmode（host の `umask 077` + `cp -R` の0600 / 0700）でtargetがfixtureを読めずexit 1になっていた（`TARGET_NODE_FIXTURE_MODULE_UNREADABLE`）。さらに失敗したtargetが `ENGAGED_FALSE` やresource candidate（CPU 25%、grace 5s）に使われ、setup stage・cgroup limitの値・stderrの種類を観測できなかった。
- How Kiro was used: Kiroのagentが、(1) bundleのmodeを明示的に0755 / 0644にしてustarで検証し、guestでtarget uidとしての読み取り・非書き込みのpreflightを追加、(2) inner unit scriptでcontroller所有のfdを最初に開いて閉じたstage tokenを記録し、`a && b` の連鎖を分割、(3) cgroup limitをcanonical値（bytes・整数・quota/period）で渡して読み戻し、(4) target rc・独立に計算した結果digest・setup結果を分けて記録し、(5) 失敗したtargetを `EXTRACTOR_FAILED` に、(6) stderr・parse失敗を閉じたtokenとdigestに、(7) candidateを有効な実行だけから導き（graceの空集合の `every` を排除、selfexitのexit code一致、明示的な `workloadRole`）、EC-ACC-28〜34の試験を追加した。試験の作成中に `b2e_stage_eval` が `set --` の後で `$1`（run id）を読む不具合を合成試験で見つけて直した。B1 code・`prep-policy.json`・`tools/prep/`・`packages/`・`.github/`・初回Actual Evidenceは変更していない。
- Observable effect: 観測できた事実のみ。(1) `npm run test:b2-entry` は92件全てpass（skip 0。EC-ACC-28〜34の新しい試験22件を含む）。初回Actual Evidence（history、SHA256 `fe9b23a0…7624c`、読むだけ）の47 runから導き直すと全candidateが `null`。(2) trial VM数は変わらず94。(3) 既存のregressionは `npm test` 357件pass、`npm run test:b1` 109件中107件pass・skip 2（このmachine）、typecheckエラー無し、`PREP_STATIC_OK checks=95`、prep checker 56件pass、`PREP_CI_ENTRY_OK`、`git diff --check` clean、host scriptとguest controllerの `bash -n` OK。
- Evidence: `tools/b2-entry/`、`docs/evidence/b2-entry/b2-entry-summary.schema.json`、design.md §16.4、tasks.md §2B（B2E.10a・B2E.10b）、commit `fix: correct B2 entry target execution evidence`。
- Limitation: 全ての試験は合成で、実測ではない。Lima VM・Smoke Probe・94 VMの再実行・networkは実行していない（未承認）。修正がactual guestで有効かは未確認。RC-10（strace MALFORMED）とRC-11（fanotify unrelated_process UNRESOLVED）は NOT_PROVEN のまま。`memory.max` に書いたbytesのactual guestでの読み戻し値は未観測。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。
- Human review: NOT_REVIEWED

### B2 Entry Closure Smoke Gate Hardening（Root Cause Patch CONDITIONAL_PASS 91/100後）
- Date: 2026-11-04
- Development phase: B2 Entry Closure / Smoke Gate Hardening（Smoke Probe・Full 94-VM rerun = NOT_AUTHORIZED）
- Kiro feature: Specs（design.md §16.4・tasks.md §2B）、実装の補助、試験の生成
- Problem: Independent Reviewが、Smoke Probeの承認の前に3点を指摘した。(1) unrelated-process helperの `b2e_unit_create … || true` がlimit readbackを素通りしていた。(2) `path-shadow.sh` はshadow mountに失敗してもexit 0になりえた。(3) EC-02のfixtureは rc 0 だけで `COMPLETED` になりえた。
- How Kiro was used: Kiroのagentが、(1) helperのunitにもreadback gateを必須にし `unrelated_reader_execution` を記録、(2) `path-shadow.sh` をattackの成功（bind mount＋shadowを通した読み取りの一致）のときだけmarkerを書いてexit 0にし、guestでは `userns = DENIED` ならattackのtargetを実行しない（NOT_RUN）ように変更、(3) positive・self_claim・fake_trace・mock_artifact・idle・path_shadowにcompletion markerを追加し、`lib/workload-result.mjs` の独立の期待値とのdigest一致を `COMPLETED` の条件にした。Human Reviewの修正指示（DENIEDではtargetを実行しない。失敗を理由一覧から除いて隠さない）に従った。EC-ACC-35・36の試験を追加した。
- Observable effect: 観測できた事実のみ。(1) `npm run test:b2-entry` は99件全てpass（skip 0。EC-ACC-35・36の新しい試験7件を含む）。(2) trial VM数は94のまま。初回Actual Evidence（SHA256 `fe9b23a0…`）は変更なし。(3) 既存のregressionは `npm test` 357件pass、`npm run test:b1` 109件中107件pass・skip 2（このmachine）、typecheckエラー無し、`PREP_STATIC_OK checks=95`、prep checker 56件pass、`PREP_CI_ENTRY_OK`、`git diff --check` clean、`bash -n` OK。
- Evidence: `tools/b2-entry/`、`docs/evidence/b2-entry/b2-entry-summary.schema.json`、design.md §16.4、tasks.md §2B（B2E.10c）、commit `fix: close B2 entry smoke gate gaps`。
- Limitation: 全ての試験は合成で、実測ではない（path-shadowの成功経路はunshare・mountのstubで確認）。Lima VM・Smoke Probe・94 VMの再実行・networkは実行していない（未承認）。RC-10・RC-11は NOT_PROVEN のまま。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。
- Human review: NOT_REVIEWED

### B2 Entry Closure 10-VM Smoke Probeの準備
- Date: 2026-11-04
- Development phase: B2 Entry Closure / Smoke Probe preparation（Smoke Gate Hardening = PASS。Smoke Probe Execution・Full 94-VM rerun = NOT_AUTHORIZED）
- Kiro feature: Specs（design.md §16.4・tasks.md §2B）、実装の補助、試験の生成
- Problem: 修正したharnessを94 VMの前に少数のVMで確かめるため、Human Review済みの10 trialを、94 trialのfull planと混同できない形で用意する必要があった。
- How Kiro was used: Kiroのagentが、(1) canonical `trialPlan()` から10件をIDで選ぶ `lib/smoke-plan.mjs`、(2) `run-entry-probes.sh` の明示的で排他的な `--authorized-smoke-run`（10件）/ `--authorized-actual-run`（94件、挙動は不変）、(3) privateなsmoke raw・sanitizedのpathとsmoke専用の `sanitize-smoke-evidence.mjs`（`docs/evidence/` に書かない）、(4) 何も決めないsmoke summaryと、その不変条件の検査（`validateSmokeSummary`）を作り、EC-ACC-37〜40の試験を追加した。
- Observable effect: 観測できた事実のみ。(1) `npm run test:b2-entry` は106件全てpass（skip 0。EC-ACC-37〜40の新しい試験7件を含む）。(2) full planは94件、smoke planは10件。初回Actual Evidence（SHA256 `fe9b23a0…`）とhistoryは変わらない。(3) 既存のregressionは `npm test` 357件pass、`npm run test:b1` 109件中107件pass・skip 2（このmachine）、typecheckエラー無し、`PREP_STATIC_OK checks=95`、prep checker 56件pass、`PREP_CI_ENTRY_OK`、`git diff --check` clean、`bash -n` OK。
- Evidence: `tools/b2-entry/lib/smoke-plan.mjs`、`tools/b2-entry/sanitize-smoke-evidence.mjs`、`tools/b2-entry/run-entry-probes.sh`、`tools/b2-entry/test/smoke.test.mjs`、design.md §16.4、tasks.md §2B（B2E.10d・B2E.10e）、commit `feat: add bounded B2 entry smoke probe plan`。
- Limitation: 全ての試験は合成・静的で、Smoke Probe・Lima VM・networkは実行していない（未承認）。smokeの実行には、承認したSHAで作られたNode manifestが必要で、`bootstrap-node.sh` は今回の範囲外のため `--authorized-actual-run` だけを受け付ける（smoke用のflagは無い）。RC-10・RC-11は NOT_PROVEN のまま。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。
- Human review: NOT_REVIEWED

### B2 Entry Closure Node bootstrapのexecution modeへのbind
- Date: 2026-11-04
- Development phase: B2 Entry Closure / Smoke Probe preparation（10-VM Smoke Plan Preparation = PASS。Smoke Probe Execution・Full 94-VM rerun = NOT_AUTHORIZED）
- Kiro feature: Specs（design.md §16.4・tasks.md §2B）、実装の補助、試験の生成
- Problem: 前回の報告で、Node bootstrapは `--authorized-actual-run` だけを受け付け、manifestはcommitにだけbindされていた。そのためSmoke用に作ったmanifestをFull runへ、またはその逆へ流用できた。
- How Kiro was used: Kiroのagentが、`lib/host.sh` に明示的なmodeの小さなhelper（flag → mode、runner mode → 要求されるmanifest mode、manifestのmode検査、modeのrunner flag）を置き、`bootstrap-node.sh` を `--authorized-smoke-run` / `--authorized-actual-run` の2 modeに分け、manifestへ `authorizationMode` を記録し、`run-entry-probes.sh` でVMの作成前にcommitとmodeの両方を照合するようにした。EC-ACC-41の試験を追加した。
- Observable effect: 観測できた事実のみ。(1) `npm run test:b2-entry` は113件全てpass（skip 0。EC-ACC-41の新しい試験7件を含む）。(2) smoke planは10件、full planは94件のまま。初回Actual Evidence（SHA256 `fe9b23a0…`）は変わらない。(3) 既存のregressionは `npm test` 357件pass、`npm run test:b1` 109件中107件pass・skip 2（このmachine）、typecheckエラー無し、`PREP_STATIC_OK checks=95`、prep checker 56件pass、`PREP_CI_ENTRY_OK`、`git diff --check` clean、`bash -n` OK。
- Evidence: `tools/b2-entry/bootstrap-node.sh`、`tools/b2-entry/run-entry-probes.sh`、`tools/b2-entry/lib/host.sh`、`tools/b2-entry/test/mode-binding.test.mjs`、design.md §16.4、tasks.md §2B（B2E.10d2）、commit `fix: bind B2 node bootstrap to execution mode`。
- Limitation: 全ての試験は合成・静的（curlはstub）で、network・Node download・Lima VM・Smoke Probeは実行していない（未承認）。run-entryのmanifest照合は、B1のassetが無いため全体ではなく同じhelperと順序の静的試験で確かめた。RC-10・RC-11は NOT_PROVEN のまま。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。
- Human review: NOT_REVIEWED

### B2 Entry Closure Smoke Root Cause Patch（EC-ACC-42〜44）
- Date: 2026-11-04
- Development phase: B2 Entry Closure / Smoke Root Cause Patch（AUTHORIZED_WITH_SCOPE。Smoke Probe・Full 94-VM rerun は未実行）
- Kiro feature: Specs（design.md §16.4・tasks.md §2B）、実装の補助、試験の生成
- Problem: 10-VM Smoke Probe（run `b2e-smoke-20261104T140905Z-32033`）で、graceの判定がlauncherの終了をGRACEFULとしていた（遅延0msと4000msが同じexit 143）。positive fixtureのchildの失敗の理由が観測できなかった。straceのparserが列揃えされたresumed recordを拒否した。
- How Kiro was used: Kiroのagentが、(1) watchdogをunit cgroupの `populated` に基づく事実の記録（`grace.ev`）に変え、`classifyGrace` とgrace専用のvalidityでGRACEFUL / KILLED / UNCONFIRMEDを決め、targetのcommandを `exec` に、(2) positiveのchildのstatus・signal・spawn errorとstderrのsignature・digestを閉じたtokenで記録し、childの成功を別に要求、(3) `splitCall` を可変の空白と閉じた結果の形に対応させ、EC-ACC-42〜44の試験を追加した。試験の作成中に、macOSのFIFOで非同期のreadがEOFで終わらないことを見つけ、試験用のharnessのcopyでだけ同期のcaptureに替えた（guestの `capture.mjs` は不変）。
- Observable effect: 観測できた事実のみ。(1) `npm run test:b2-entry` は126件全てpass（skip 0。EC-ACC-42〜44の新しい試験13件を含む。watchdogの試験は実際の `b2e_unit_run` をfile-backedの偽のcgroupで動かした）。(2) smoke planは10件、full planは94件のまま。初回Actual Evidenceと保存済みのSmoke Evidenceは変わらない。(3) 既存のregressionは `npm test` 357件pass、`npm run test:b1` 109件中107件pass・skip 2（このmachine）、typecheckエラー無し、`PREP_STATIC_OK checks=95`、prep checker 56件pass、`PREP_CI_ENTRY_OK`、`git diff --check` clean、`bash -n` OK。
- Evidence: `tools/b2-entry/guest/entry-guest.sh`、`tools/b2-entry/guest/fixtures/engagement-fixture.mjs`、`tools/b2-entry/lib/{resource,engagement,workload-result}.mjs`、`tools/b2-entry/sanitize-evidence.mjs`、`tools/b2-entry/sanitize-smoke-evidence.mjs`、`tools/b2-entry/test/smoke-root-cause.test.mjs`、design.md §16.4、tasks.md §2B（B2E.10e1）、commit `fix: close B2 entry smoke root causes`。
- Limitation: 全ての試験は合成・静的で、actual guestでは未確認（Smoke Probe未実行）。positiveのchildが初回Smokeで失敗した原因は未証明のまま（今回は観測できるようにしただけ）。graceの初回Smokeでの仕組み（shellのwrapper）は未証明で、`exec` は予防の修正。RC-10・RC-11は NOT_PROVEN のまま。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。
- Human review: NOT_REVIEWED

### B2 Entry Closure Independent Audit follow-up（EC-ACC-45〜47）
- Date: 2026-11-04
- Development phase: B2 Entry Closure / Independent Audit follow-up（Human Decision REWORK_REQUIRED on `4f2a990`。Smoke Probe・Full 94-VM rerun は未実行）
- Kiro feature: Specs（design.md §16.4・tasks.md §2B）、実装の補助、試験の生成
- Problem: 独立監査で3点の不足を指摘された。(1) kill直前のcgroup状態が記録されず、状態が読めない場合もKILLEDになり得た。(2) 失敗したkillの後の `wait` に上限が無かった。(3) straceのparserが未解決の `<unfinished ...>` を最後に調べず、rootのexit recordだけで完全と見なしていた。
- How Kiro was used: Kiroのagentが、(1) `pre_kill_state` を `grace.ev` に記録し、`classifyGrace` がKILLEDにPOPULATEDを要求するように、(2) `b2e_wait_bounded` でlauncherとcapture readerの回収に上限を置き、回収の事実（`launcher_reaped` / `capture_reaped`）、`NOT_REAPED`、`INVALID_NOT_REAPED`、guestの終了コード75を加え、(3) 未解決のunfinishedを `UNRESOLVED_UNFINISHED` で失敗させ、全processのexit recordを完全性の条件にし、EC-ACC-45〜47の試験を追加した。全体の試験の実行中に、harness.test.mjsのEC-ACC-27が一時dirの削除で `ENOTEMPTY` になることを見つけた。使い捨てrepoで、2回目のcommitの約2秒後にloose objectが3つのpackへ変わるのを観測した（git 2.54。backgroundの処理が削除と競合したと推定）。base `4f2a990` の内容では起きず、このpatchの内容では毎回起きた。gitが自動で起動する条件は確認していない。試験用の使い捨てrepoでだけ `gc.auto=0`・`maintenance.auto=false` にした（3つの試験file）。
- Observable effect: 観測できた事実のみ。(1) `npm run test:b2-entry` は132件全てpass（skip 0。EC-ACC-45〜47の新しい試験6件。watchdogの試験は実際の `b2e_unit_run` をfile-backedの偽のcgroupで動かし、killが失敗しlauncherが戻らない場合も約7.6秒で非成功（`launcher_reaped FORCED`、`capture_reaped NO`、`NOT_REAPED`）で終わった）。(2) smoke planは10件、full planは94件のまま。初回Actual Evidenceと保存済みのSmoke Evidenceは変わらない。(3) `npm test` 357件pass、`npm run test:b1` 107件pass・skip 2（このmachine）、typecheckエラー無し、`PREP_STATIC_OK checks=95`、prep checker 56件pass、`PREP_CI_ENTRY_OK`、`git diff --check` clean、`bash -n` OK。
- Evidence: `tools/b2-entry/guest/entry-guest.sh`、`tools/b2-entry/lib/{resource,engagement,diagnostics}.mjs`、`tools/b2-entry/sanitize-evidence.mjs`、`tools/b2-entry/sanitize-smoke-evidence.mjs`、`tools/b2-entry/test/{smoke-root-cause,smoke,harness,mode-binding}.test.mjs`、`tools/b2-entry/test/resource-support.mjs`、design.md §16.4、tasks.md §2B（B2E.10e2）、commit `fix: harden B2 entry grace and strace audit gaps`。
- Limitation: 全ての試験は合成・静的で、actual guestでは未確認。実際のstraceでthreadのexit recordが欠ける場合や、process終了時にresumeされないunfinishedが出る場合は、正しいtraceも `EXTRACTOR_FAILED` になり得る（fail closed）。SIGKILLしたlauncherはpost recordを書かないので、そのrunは `INVALID_TARGET_NOT_STARTED` として先に無効になる。`launcher_reaped NO`（SIGKILLの後も残る）は合成の単体試験だけで確認した。RC-10・RC-11は NOT_PROVEN のまま。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。
- Human review: NOT_REVIEWED

### B2 Entry Closure strace Execution / Parser Compatibility（EC-ACC-48）
- Date: 2026-11-04
- Development phase: B2 Entry Closure / Remote Audit follow-up（Human Decision REWORK_REQUIRED on `2ee7844`、MINIMAL_PATCH_ONLY。Smoke Probe・Full 94-VM rerun は未実行）
- Kiro feature: Specs（design.md §16.4・tasks.md §2B）、実装の補助、試験の生成
- Problem: GitHub Remote Auditで、guestが `strace -f -qq` を使う一方、`parseStrace` がtraceした全processのexit recordを要求する矛盾が見つかった。strace(1) では `-qq` はprocessのexit statusの通知を抑えるので、正常なtraceも `complete=false` になり `ENGAGED_TRUE` に届かない。
- How Kiro was used: Kiroのagentがstrace(1)（man7.org）で `-q` = attach・personality、`-qq` = それに加えてexitの抑制であることを確かめ、guestのoptionを `-q` に替え、EC-ACC-48の静的試験と合成のtraceの試験（`tools/b2-entry/test/strace-compat.test.mjs`）を追加し、`docs/evidence/b2-entry/README.md` の方式の記述を直した。EC-ACC-47の完全性の条件は変えていない。
- Observable effect: 観測できた事実のみ。`npm run test:b2-entry` 136件全てpass（EC-ACC-48の試験4件）。`-qq` に戻した文字列では静的のcheckが一致する（guardが空でない）ことを試験の中で確かめた。`npm test` 357件pass、`npm run test:b1` 107件pass・skip 2、typecheckエラー無し、`PREP_STATIC_OK checks=95`、prep checker 56件pass、`PREP_CI_ENTRY_OK`、`bash -n` OK、plan 94 / 10件。初回Actual Evidenceと保存済みのSmoke Evidenceは変わらない。
- Evidence: `tools/b2-entry/guest/entry-guest.sh`、`tools/b2-entry/lib/engagement.mjs`（commentだけ）、`tools/b2-entry/test/{strace-compat.test.mjs,support.mjs}`、`docs/evidence/b2-entry/README.md`、design.md §16.4、tasks.md §2B（B2E.10e3）、commit `fix: keep strace exit records for B2 entry parser`。
- Limitation: 実際のstraceの出力では未確認（VM・strace未実行）。実際のtraceに `+++ superseded by execve in pid N +++` などparserの知らないrecordが出れば `EXTRACTOR_FAILED`（fail closed）になる。RC-10・RC-11は NOT_PROVEN のまま。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。
- Human review: NOT_REVIEWED

### B2 Entry Closure Second Smoke RCA Closure Patch（EC-ACC-49・EC-ACC-50）
- Date: 2026-11-05
- Development phase: B2 Entry Closure / Second Smoke RCA Closure Patch（MINIMAL_PATCH_AUTHORIZED、run `b2e-smoke-20261105T003209Z-55100`、harness `3707c75`。Smoke Probe・Full 94-VM rerun は未実行）
- Kiro feature: Specs（design.md §16.4・tasks.md §2B）、実装の補助、試験の生成
- Problem: 2回目のSmokeで、(1) `rs_grace_g1_d4000` が `graceOutcome = KILLED` なのに `INVALID_FACTS_UNAVAILABLE` だった（`cgroup.kill` がinner scriptも終わらせ、post recordが `PRE_EXEC` で止まり `disk_full = VERIFY_ERROR`。利用者がrawで確認）。(2) `st_positive` / `fa_positive` のchildが exit 1・`PERMISSION_DENIED` で失敗したが、何が拒否されたかがEvidenceに無かった。Kiroは `.kiroignore` により `.phantom-private/` を読めず、迂回していない。
- How Kiro was used: Kiroのagentが、(1) guestに `disk_observation` を加え、`classifyRunTermination` で検証済みKILLEDだけの分類経路（`NOT_OBSERVABLE_AFTER_KILL`）を作り、`runValidity` に `INVALID_DISK_NOT_OBSERVED` を加え、(2) `childErrorTokens`（`lib/diagnostics.mjs`）とguestの `child_errno` / `child_syscall` / `child_denied_target` / `child_cwd_access` を加え、両sanitizerに出し、EC-ACC-49・50の試験を追加した。
- Observable effect: 観測できた事実のみ。`npm run test:b2-entry` 142件全てpass（新しい試験6件。watchdogの試験は実際の `b2e_unit_run` で、post recordがkillで失われる場合を再現した）。`npm test` 357件pass、`npm run test:b1` 107件pass・skip 2、typecheckエラー無し、`PREP_STATIC_OK checks=95`、prep checker 56件pass、`PREP_CI_ENTRY_OK`、`bash -n` OK、plan 94 / 10件。初回Actual Evidenceは変わらない。保存済みのSmoke Evidenceのfileの更新時刻は変わらない（内容は読んでいない）。
- Evidence: `tools/b2-entry/guest/entry-guest.sh`、`tools/b2-entry/lib/{resource,diagnostics}.mjs`、`tools/b2-entry/sanitize-evidence.mjs`、`tools/b2-entry/sanitize-smoke-evidence.mjs`、`tools/b2-entry/test/{smoke-root-cause,smoke}.test.mjs`、design.md §16.4、tasks.md §2B（B2E.10e4）、commit `fix: close second B2 smoke grace and child diagnostics gaps`。
- Limitation: 全ての試験は合成で、actual guestでは未確認。positive childの失敗の原因は未証明のまま（今回は観測できる範囲を増やしただけ）。`child_cwd_access` はcontrollerのmountの見え方で調べ、unitの中の見え方とは違い得る。killされたrunのdiskの状態は観測できないまま（diskの制限が起きなかった証拠ではない）。RC-10・RC-11は NOT_PROVEN のまま。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。
- Human review: NOT_REVIEWED

### B2 Entry Closure Positive Child CWD（EC-ACC-51）
- Date: 2026-11-05
- Development phase: B2 Entry Closure / MINIMAL_PATCH_AUTHORIZED（3回目のSmoke `b2e-smoke-20261105T014432Z-62762`、harness `a783982`。Smoke Probe・Full 94-VM rerun は未実行）
- Kiro feature: Specs（design.md §16.4・tasks.md §2B）、実装の補助、試験の生成
- Problem: 3回目のSmokeで、strace・fanotifyのpositiveだけが未成立だった（child exit NONZERO、PERMISSION_DENIED、`childCwdAccess INACCESSIBLE`、errno・syscall・denied targetはUNKNOWN）。仮説H-A1: targetが入れないcontrollerのcwdを引き継ぎ、childのNode.jsが正常に動けない。
- How Kiro was used: Kiroのagentが、まずこのmachine（macOS、Node.js 26.8.1）で、読めないcwdと削除したcwdから `node -e` とpositive fixtureを動かした。どちらもchildは exit 0 で、Node.jsの失敗は再現しなかった。次に、inner unit scriptで `/run/b1u/work` へ移り、target uidで確かめる段階を足し、`target_workdir_access` を加え、`child_cwd_access` をなくし、EC-ACC-51の試験（`tools/b2-entry/test/workdir.test.mjs`）を追加した。合成の試験は、cwdに依存する代わりのtargetで、引き継いだ読めないcwdでは失敗し、`/run/b1u/work` では成功することを示す。
- Observable effect: 観測できた事実のみ。`npm run test:b2-entry` 147件全てpass（EC-ACC-51の試験5件）。`npm test` 357件pass、`npm run test:b1` 107件pass・skip 2、typecheckエラー無し、`PREP_STATIC_OK checks=95`、prep checker 56件pass、`PREP_CI_ENTRY_OK`、`bash -n` OK、plan 94 / 10件。初回Actual Evidenceは変わらない。保存済みのSmoke Evidence 3回分のfileの更新時刻は変わらない（内容は読んでいない）。
- Evidence: `tools/b2-entry/guest/entry-guest.sh`、`tools/b2-entry/sanitize-evidence.mjs`、`tools/b2-entry/sanitize-smoke-evidence.mjs`、`tools/b2-entry/test/{workdir,root-cause,smoke-root-cause,smoke}.test.mjs`、design.md §16.4、tasks.md §2B（B2E.10e5）、commit `fix: run B2 entry targets in the unit work directory`。
- Limitation: H-A1は未証明のまま。このmachineのNode.jsではcwdによる失敗が再現せず、guestのLinux・Node.js 26.13.0で同じ仕組みかは実機でしか確かめられない。試験の身元の変更（setpriv）はstubで、rootでの実行は未確認。RC-10・RC-11は NOT_PROVEN のまま。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。
- Human review: NOT_REVIEWED

### B2E.11 Human Decision & Closure Preparation
- Date: 2026-11-05
- Development phase: B2 Entry Closure / B2E.11 EC-HUMAN-GATE（Human Decision `B2E11_CONDITIONALLY_APPROVED`、reviewed commit `1aebd01`。新しい測定・VM・Smoke・Fullは無し）
- Kiro feature: Specs（design.md §16.3〜16.5・tasks.md §2B・新規 `b2e-11-human-decision-record.md`）、実装の補助、試験の生成
- Problem: 94-VM Full Probeの測定から、B2 Product Implementationへ渡す方針（EC-01・EC-02の決定、EC-03の初期設計基準と未決事項）を、測定Evidenceを変えずに記録する。P2-1（偶数件の中央値が下側の値）、P2-2（Grace KILLEDの `SETUP_FAILED` の意味）、P2-3（Full Evidenceの固定SHA検査）を閉じる。
- How Kiro was used: Kiroのagentが、保存済みのsummary（tracked）だけを読み、方式の比較の表・資源の候補・実測の条件を記録にまとめ、Task Aの `methodId` の検査（`identifier`・`s5-support.ts`）を読んで互換性を確かめた。`lib/resource.mjs` の `median` を直し、保存したrunsから候補を再計算してCorrigendumを作り（CPUの中央値だけが変わり、候補は不変）、P2-1〜3の試験を追加した。tasks.mdのB2E.9・B2E.10・B2E.10eを、元の記述を残して完了の状態に直した。
- Observable effect: 観測できた事実のみ。`npm run test:b2-entry` 151件全てpass（B2E.11の試験4件）。`npm test` 357件pass、`npm run test:b1` 107件pass・skip 2、typecheckエラー無し、`PREP_STATIC_OK checks=95`、prep checker 56件pass、`PREP_CI_ENTRY_OK`、`bash -n` OK、plan 94 / 10件。測定Evidence（初回Actual・94-VM Full・private Smoke）は変わらない。
- Evidence: `.kiro/specs/02-isolated-runner-evidence/b2e-11-human-decision-record.md`、design.md §16.3〜16.5、tasks.md §2B（B2E.9・B2E.10・B2E.10e・B2E.11a〜c）、`docs/evidence/b2-entry/README.md`、`tools/b2-entry/lib/resource.mjs`、`tools/b2-entry/test/smoke-root-cause.test.mjs`、commit `docs: record B2E.11 human decision and P2 follow-up`。
- Limitation: EC-03の候補は資源ごとに単独で測ったもので、組み合わせ・実際のworkload・長いwallは未測定。VMの起動の負荷は測っていない（記録の値は参考で `NOT_MEASURED`）。`sanitize-evidence.mjs` の下側の中央値は範囲外として残した（OI-07）。RC-10・RC-11・H-A1は NOT_PROVEN のまま。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。
- Human review: NOT_REVIEWED

### B2-P0 Product Implementation Design Closure
- Date: 2026-11-05
- Development phase: Task B / B2-P0（Human Decision `B2E11_APPROVED_WITH_AMENDMENT`、Authorization `B2_P0_DESIGN_ONLY`。文書と静的検証だけ。VM・Network・Smoke・Fullなし）
- Kiro feature: Specs（新規 `b2-p0-design-closure.md`、design.md §15・§16.6、tasks.md §3、B2E.11 Decision Recordの §0 Amendment）
- Problem: B2 Product Implementationの前に、OI-01〜08の設計・安全条件・Acceptanceを決める。B2E.11の記録がFRESH_VM_PER_TRIALを未決事項（OI-04）にしていた誤りを直す。
- How Kiro was used: Kiroのagentが、Task Aの契約（`RuntimeProfile`・`ReproContract`・`identifier`・`s5-support.ts`・`EXECUTION_STATUSES`）を読み、時間のfieldがTask Aに無いこと、methodIdの一致をTask Aが検査しないことを確かめ、それを前提に設計の選択肢・推奨・反対意見、fail-closedの条件、B2-P1〜P4とB2P-ACC、HD-B2P-01〜14、Product Blockerをまとめた。B2E.11の記録のOI-04は経緯を残して訂正した。
- Observable effect: 観測できた事実のみ。製品code・harness・Evidenceは変更していない。Regressionは commit の報告のとおり。
- Evidence: `.kiro/specs/02-isolated-runner-evidence/b2-p0-design-closure.md`、`b2e-11-human-decision-record.md` §0、design.md §15・§16.6、tasks.md §3（3.0〜3.0e）、commit `docs: close B2-P0 product implementation design`。
- Limitation: 設計の文書だけで、どの案も実測していない（VM overhead、長時間wall、組み合わせ、tmpfs layout、実workloadは未測定）。全ての推奨はHuman Decisionで確定する。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。
- Human review: NOT_REVIEWED

### B2-P0 Final Amendments & B2-P1 Authorization Preparation
- Date: 2026-11-05
- Development phase: Task B / B2-P0（Human Decision `B2_P0_ACCEPTED_WITH_AMENDMENTS`、Authorization `B2_P1_AUTHORIZATION_PREP_ONLY`。文書と静的検証だけ）
- Kiro feature: Specs（`b2-p0-design-closure.md` の局所修正、新規 `b2-p1-authorization-proposal.md`、design.md §16.6、tasks.md §3）
- Problem: B2-P0のRemote Independent Auditで、予算のsemantics（Admissionと実行時の期限の区別、VM overheadと試行の二重計上、未開始の試行の扱い、cleanupの失敗の報告）と、Resource Policyの例の矛盾（候補の memory 128 / disk 64 が推奨の不変条件を満たさない）が指摘された。B2-P1の最初の実装の限定のAuthorizationの案が要る。
- How Kiro was used: Kiroのagentが、design.md §7.1の許された遷移の中で期限の停止を表せるかを確かめて §3.2・§4.2を書き直し、測定の格子で不変条件を計算して §5.3を訂正し、`prep-policy.json`・`tools/prep/check.mjs`・B2 Entryの `checkScope` と試験を読んで、phaseを変えたときに失敗する試験を特定し、B2-P1aだけのAuthorizationの案（許可・禁止のfile、受入、停止条件、付録AのJSON）を書いた。`prep-policy.json` は変えていない。
- Observable effect: 観測できた事実のみ。製品code・harness・Evidence・Task A・B1・`prep-policy.json` は変更していない。Regressionは commit の報告のとおり。
- Evidence: `.kiro/specs/02-isolated-runner-evidence/b2-p0-design-closure.md`、`b2-p1-authorization-proposal.md`、design.md §16.6、tasks.md §3（3.0′・3.0a）、commit `docs: amend B2-P0 design and prepare B2-P1 authorization`。
- Limitation: 設計と提案の文書だけで、どれも実装・実測していない。HD-B2P-14は未承認。付録Aの値（basisのcommit・日付）は人間が埋める。Measured Verification: DISABLED。B2 Product Implementation: NOT_AUTHORIZED。
- Human review: NOT_REVIEWED

### B2-P1a Authorization Migration
- Date: 2026-11-05
- Development phase: Task B / Authorization Migration（Human Decision `B2_P1A_AUTHORIZATION_PROPOSAL_ACCEPTED_WITH_AMENDMENT`、Authorization `HD_B2P_14A_AUTHORIZED_POLICY_MIGRATION_ONLY`。製品codeの実装なし。VM・Networkなし）
- Kiro feature: 実装の補助（policy・checker・静的試験）、Specs（b2-p0 §3.2.3・§3.2.5、承認案、design.md §16.6、tasks.md §3）
- Problem: B2 Entry ClosureからB2-P1aへ、承認の記録を安全に移す。古いscopeを失わず、暗黙のfallbackや2つのscopeの合成を許さず、live policyでB2 Entryの実機probeが起動前に止まることを確かめる。run全体のAdmissionの拒否でRunRecordを捏造しない設計に直す。
- How Kiro was used: Kiroのagentが、付録Aと人間の決定（basis `7c6cfe3`、2026-11-05）どおりに `prep-policy.json` の承認の欄だけを置き換え（baseline SHA・minimumNodeMajor・MCPの制約は不変）、`tools/prep/check.mjs` に完全一致のP1aのauthorizationを加え、prepの自己試験を「現在 = P1a」「B2 Entry = 凍結した状態から始める」に分けた。B2 Entryのharness本体は変えず、試験の仮のrootに凍結したpolicyを置き、live policyでbootstrap・runnerが `PHASE_NOT_B2_ENTRY_CLOSURE` で止まり、curl・private directory・raw Evidenceを作らないことを試験にした。
- Observable effect: 観測できた事実のみ。prepの自己試験 60件pass（P1aの完全一致・拡大の拒否・fallback / 合成の拒否・凍結したB2 Entryの認識を含む）、`npm run test:b2-entry` 155件pass（新しい試験4件）。その他のRegressionは commit の報告のとおり。
- Evidence: `prep-policy.json`、`tools/prep/check.mjs`、`tools/prep/check.test.mjs`、`tools/b2-entry/test/{fixtures/b2-entry-closure-prep-policy.json,authorization-migration.test.mjs,support.mjs,harness.test.mjs,mode-binding.test.mjs,smoke.test.mjs,evidence.test.mjs}`、`.kiro/specs/02-isolated-runner-evidence/{b2-p0-design-closure.md,b2-p1-authorization-proposal.md,design.md,tasks.md}`、commit `chore: migrate authorization to B2-P1a runner policy scope`。
- Limitation: B2-P1aの製品code（`packages/runner-controller/**`）は実装していない。実装の開始はRemote Independent AuditのPASSと次のHuman Gateの後だけ。B2 Entryの実機probeは新しいphaseでは実行できない（意図した動作）。Measured Verification: DISABLED。
- Human review: NOT_REVIEWED

### B2-P1a Runner Controller pure functions
- Date: 2026-11-05
- Development phase: Task B / B2-P1a（Human Decision `HD_B2P_14_B2_P1A_IMPLEMENTATION_AUTHORIZED`、Authorization `TASK_B_B2_P1A_RUNNER_POLICY_ONLY`、baseline `7ce8f05`。VM・Network・Smoke・Fullの実行なし）
- Kiro feature: 実装（純粋な関数と単体・統合試験）、Specs（b2-p0 §2.3・§3.2・§4.2・§5.3、承認案 §2・§5）、Steering（境界・言語）
- Problem: Runner Policy・Admission・Run Deadline・試行の結果・Resource不変条件・methodIdのpreflight・統計を、VMを動かす前に閉じた規則として固定する。拒否でRunRecordを捏造せず、計算できない値を推定で埋めない。
- How Kiro was used: Kiroのagentが設計の節から `packages/runner-controller/src/` の10 moduleを作り、受入ID（B2P-ACC-03・06・08〜10・20・21・35・50〜52）ごとに試験を書いた。Task Aとの整合はTask Aの公開API（`validateRuntimeProfile`・`validateReproContract`・`validateRunRecord`・`runGateLayer`・`computeArtifactDigest`）と合成の入力で確かめた。試験の検出力は、srcの11か所の比較・規則を一時的に変えて試験が失敗することで確かめた（11件とも検出。srcは元に戻した）。lockfileは承認済みのcommandだけで更新した。
- Observable effect: 観測できた事実のみ。P1a試験 75件pass、`npm test` 432件pass、`npm run typecheck` exit 0、`npm run test:b1` 109件（107 pass、2件はKiro Sandboxでsocketを開けないための既存のskip。CIで実行）、`npm run test:b2-entry` 155件pass、prepの検査 `PREP_STATIC_OK checks=95`・自己試験60件pass・CI entry OK、B1 / B2 Entryのshell `bash -n` OK、`docs/evidence` の追跡file 20件のSHA-256が変更前と一致、`.phantom-private` の追跡0件、`git diff --check` OK。
- Evidence: `packages/runner-controller/**`、root `package.json`、`package-lock.json`、`.kiro/specs/02-isolated-runner-evidence/tasks.md`（3.0a-1）、commit `feat: implement B2-P1a runner controller pure functions`。
- Limitation: 全て合成の入力（`synthetic`）で、実測ではない。`npm ci` は実行していない（CIで実行される）。B2-P1b以降（状態機械・ledger・Lima backend・Node.js pin）は未実装・未承認。Measured Verification: DISABLED。
- Human review: `B2_P1A_CHANGES_REQUIRED`（reviewed commit `a122a48`。P1指摘2件、次のエントリで修正）

### B2-P1a Final Audit Fixes
- Date: 2026-11-05
- Development phase: Task B / B2-P1a（Human Review `B2_P1A_CHANGES_REQUIRED`、Authorization `TASK_B_B2_P1A_RUNNER_POLICY_ONLY`。VM・Network・Smoke・Fullの実行なし）
- Kiro feature: 実装の修正と試験（Remote Independent Auditの指摘への対応）
- Problem: (P1-1) Task Aの検証を通らない入力をmethodIdの不一致と同じ理由で記録し、原因を混同していた。(P1-2) 資源の既定値の採用の判定が、自己申告のHuman Gate IDとmeasured PASSだけで `ADOPTED` を返せた。
- How Kiro was used: Kiroのagentが、`ARTIFACT_VALIDATION_FAILED` を閉じた語彙に加えてpreflightの分類を排他にし、採用の判定から `ADOPTED` の出力を取り除いた（構造の検査だけ、常に `NOT_ADOPTED` / `NOT_VERIFIED`）。期待値は理由とruleの両方を検査する形に強めた。修正箇所の6か所を一時的に壊して試験が失敗することを確かめた（6件とも検出。srcは元に戻した）。
- Observable effect: 観測できた事実のみ。P1a試験 82件pass。その他のRegressionはcommitの報告のとおり。
- Evidence: `packages/runner-controller/{src/reasons.ts,src/method-consistency.ts,src/admission.ts,src/resource-invariant.ts,README.md,test/*.test.ts}`、`.kiro/specs/02-isolated-runner-evidence/tasks.md`（3.0a-2）、commit `fix: separate artifact validation failures and stop unverified resource adoption`。
- Limitation: 合成の入力だけ。`ADOPTED` を判定する検証（Human Decisionと実測Evidenceの真正性）は未実装で、後続のWPの対象。p90の方式・件数と `trialWallHardMax` の上限は暫定の実装規則。Measured Verification: DISABLED。
- Human review: `B2_P1A_ACCEPTED`（2026-11-05）

### B2-P1b + P1d Offline Implementation
- Date: 2026-11-05
- Development phase: Task B / B2-P1b＋P1d（Human Decision `B2_P1A_ACCEPTED`＋`B2_P1BD_OFFLINE_IMPLEMENTATION_AUTHORIZED`、Authorization `TASK_B_B2_P1BD_OFFLINE_ONLY`。Lima・実VM・Network・Node.jsの実行なし）
- Kiro feature: Authorizationの移行（policy・checker・自己試験）、実装と試験、Specs（design.md §7.1・§7.2・§16.7、b2-p0 §2.3・§3.2・§5.3・§11・§12、承認案 §8）
- Problem: 状態機械・write-ahead ledger・回収とNode.js pinの照合を、実VMとnetworkを使わずに閉じた規則として固定する。FRESH_VM_PER_TRIALと§7.1の表の矛盾（HD-B2P-17）を解消する。
- How Kiro was used: Kiroのagentが、最初にAuthorizationだけを移すcommit（`255e8f4`）を作り、B2-P1aのpolicyを固定SHA-256のfixtureとして保全し、checkerで再有効化・fallback・合成を拒否する自己試験を加えた。その後、§7.1の表をそのまま閉じた状態機械にし、試行ごとのVMをledgerの資源のlifecycleで表した（表は不変）。偽のbackendは呼び出しの時点でledgerを読み、作成の前にintent・削除の前にrequestが確定していることを検査した。crashは偽のbackendの例外で全ての呼び出しの位置に注入し、途中で切れた書き込みはstoreを包んで注入した。Node.js pinは合成のtar.gz（ustar・GNU long name・pax）で照合した。srcの21か所の規則を一時的に壊して試験が失敗することを確かめた（21件とも検出。srcは元に戻した）。checkerの2か所の変異も自己試験が検出した。
- Observable effect: 観測できた事実のみ。P1a＋P1bdの試験 132件pass、`npm test` 489件pass、`npm run typecheck` exit 0、`npm run test:b1` 109件（107 pass、既存のskip 2件）、`npm run test:b2-entry` 155件pass、prepの検査 `PREP_STATIC_OK checks=95`・自己試験62件pass・CI entry OK、`bash -n` OK、`docs/evidence` の20件のSHA-256が不変、`.phantom-private` の追跡0件、試験の後に一時directoryが残らない。
- Evidence: `prep-policy.json`、`tools/prep/{check.mjs,check.test.mjs,fixtures/b2-p1a-runner-policy-prep-policy.json}`、`tools/b2-entry/test/authorization-migration.test.mjs`、`packages/runner-controller/**`、`.kiro/specs/02-isolated-runner-evidence/{b2-p0-design-closure.md,b2-p1-authorization-proposal.md,design.md,tasks.md}`、commit `chore: migrate authorization to B2-P1b + P1d offline scope`・`feat: implement B2-P1b controller ledger and B2-P1d runtime pin verification`。
- Limitation: 全て合成・オフライン。実VMでの状態機械・回収、取得済みの実archiveの照合、guest内の実行による版・archの確認は `NOT_RUN`。PGP署名は `NOT_PERFORMED`。B2-P1c以降は未承認。Measured Verification: DISABLED。
- Human review: `B2_P1BD_OFFLINE_ACCEPTED_WITH_CONDITIONS`＋`HD_B2P_17_APPROVED`（2026-11-05。条件: Runtime Pinの差し替え口の撤去とLedgerの強化。次のエントリで対応）

### B2-P1c Offline Backend
- Date: 2026-11-05
- Development phase: Task B / B2-P1c（Human Decision `B2_P1BD_OFFLINE_ACCEPTED_WITH_CONDITIONS`＋`HD_B2P_17_APPROVED`＋`B2_P1C_OFFLINE_IMPLEMENTATION_AUTHORIZED`、Authorization `TASK_B_B2_P1C_OFFLINE_BACKEND_ONLY`。limactl・VM・Network・Node.jsの実行なし）
- Kiro feature: Authorizationの移行（policy・checker・自己試験）、実装と試験、Specs（b2-p0 §11・§12、承認案 §9、design.md §16.8）
- Problem: 監査の条件（製品経路の任意のpinの差し替え、試験用storeの製品への流用）を解消し、Lima backendを、B1の隔離の制約を弱めずに、実行できない形で実装する。
- How Kiro was used: Kiroのagentが、Authorizationだけを移すcommit（`a15c28f`）の後に、Controllerを核（package entryから出さない）・製品の入口（承認済みpinに固定、private ledgerだけ）・試験専用の入口（`src/testing/`）に分けた。製品のledger storeをowner-only・lock・容量・fsyncつきで作り、本番directoryは開けない形にした。Lima backendは偽のtransportだけで動かし、B1のtemplate・12項目の構成検査・削除確認の規則と一致することを試験で照合した。srcの28か所の規則を一時的に壊し、27件を試験が検出した（残る1件は、`pinTrust` とpinのdigestの二重の検査の片方を外したもの。もう片方が働くため検出されない）。checkerの2か所の変異も自己試験が検出した。取得済みの実Node.js archiveを読み取りだけで照合した（`VERIFIED_OFFLINE`・`APPROVED_PIN`）。
- Observable effect: 観測できた事実のみ。P1a＋P1bd＋P1cの試験 167件pass。その他のRegressionはcommitの報告のとおり。
- Evidence: `prep-policy.json`、`tools/prep/{check.mjs,check.test.mjs,fixtures/b2-p1bd-offline-prep-policy.json}`、`tools/b2-entry/test/authorization-migration.test.mjs`、`packages/runner-controller/**`、`.kiro/specs/02-isolated-runner-evidence/{b2-p0-design-closure.md,b2-p1-authorization-proposal.md,design.md,tasks.md}`、commit `chore: migrate authorization to B2-P1c offline backend scope`・`feat: harden runtime pin and ledger and implement B2-P1c Lima backend offline`。
- Limitation: Lima backendは偽のtransportだけで試験した（実機の受入は `NOT_RUN`）。実transport・guest agentは実装していない。製品のprivate data directoryへの書き込みは不可。PGP署名は `NOT_PERFORMED`。Measured Verification: DISABLED。
- Human review: `B2_P1C_OFFLINE_ACCEPTED_WITH_CONDITIONS`（2026-11-05）

### B2 Real Execution Readiness (code only)
- Date: 2026-11-05
- Development phase: Task B / B2 Real Execution Readiness（Human Decision `B2_P1C_OFFLINE_ACCEPTED_WITH_CONDITIONS`＋`B2_REAL_EXECUTION_READINESS_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_REAL_READINESS_CODE_ONLY`。子process・limactl・VM・Network・Node.jsの実行なし）
- Kiro feature: Authorizationの移行（policy・checker・自己試験）、実装と試験、Specs（`b2-real-smoke-1vm-plan.md`、承認案 §10、design.md §16.9、b2-p0 §12）
- Problem: P1cの成果を、限定された実機Smokeで検証できる状態へ引き上げる。ただし何も実行できないまま。
- How Kiro was used: Kiroのagentが、Authorizationだけを移すcommit（`778dbc0`）の後に、実transportの論理を注入したprocess adapterの上に作り（adapterの実装はsrcに置かない）、自己申告の `kind` を登録簿に置き換え、Human-gatedの実行の入口（常にREFUSED）、private ledgerのsession、1-VM Smokeの計画と合成E2Eを作った。Lima backendの「作成済み」の判定の欠陥（`UNCONFIRMED` の状態を作成の成功と扱いうる）を見つけて直した。srcの26か所の規則を一時的に壊し、24件を試験が検出した（残る2件: 他の検査と重複する `killSent` の検査と、作成の時点で既に検査済みの実行時の認可の再検査）。checkerの2か所の変異も自己試験が検出した。
- Observable effect: 観測できた事実のみ。P1a〜Readinessの試験 189件pass。その他のRegressionはcommitの報告のとおり。
- Evidence: `prep-policy.json`、`tools/prep/{check.mjs,check.test.mjs,fixtures/b2-p1c-offline-backend-prep-policy.json}`、`tools/b2-entry/test/authorization-migration.test.mjs`、`packages/runner-controller/**`、`.kiro/specs/02-isolated-runner-evidence/{b2-real-smoke-1vm-plan.md,b2-p0-design-closure.md,b2-p1-authorization-proposal.md,design.md,tasks.md}`、commit `chore: migrate authorization to B2 real execution readiness (code only)`・`feat: add human-gated real Lima transport readiness and 1-VM smoke plan`。
- Limitation: 全て合成。実機の受入は全て `NOT_RUN`。process adapterの実装・Guest Agent・本番のledgerの場所は未実装・未決定。Measured Verification: DISABLED。
- Human review: `ACCEPTED_WITH_CONDITIONS`（91/100、2026-11-05。条件への対応は次のエントリ）

### B2 Pre-Smoke Hardening (code only)
- Date: 2026-11-05
- Development phase: Task B / B2 Pre-Smoke Hardening（Human Decision `B2_PRE_SMOKE_HARDENING_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_PRE_SMOKE_HARDENING_CODE_ONLY`。子process・limactl・VM・Network・guest内の実行なし）
- Kiro feature: Authorizationの移行（policy・checker・自己試験）、実装と試験、Specs（design.md §16.10、承認案 §11、`b2-real-smoke-1vm-plan.md` §1・§5〜§7、b2-p0 §12）
- Problem: 監査の条件（`issuedBy: "human"` を真正性とみなしうる、HEADだけでcodeを結び付けない、以前のrunの完全性が呼び出し側の一覧に依存、Evidenceのclassを呼び出し側が宣言）を、何も実行できないまま解消する。
- How Kiro was used: Kiroのagentが、Authorizationだけを移すcommit（`79b6b5e`）の後に、Ed25519の署名つきの認可（信頼の起点は空のまま、Kiroは鍵を作らない）、`.git` を読むだけのHEADとcode digest、Private Run Registry、固定の順序のOrchestrator、Evidenceのclassの導出、process監視の論理を作った。OSのprocess bindingは、同期の連鎖では正しいsignalの段階的な送信ができないと判断して書かず、Blockerとして報告した。静的な境界の規則（`implements ProcessAdapter`）は、監視の論理のためだけに変え、その変更を報告した。srcの40か所の規則を一時的に壊し、最初の実行で38件を検出、残った2件を分類した（1件は試験の不足で試験を加えて検出、1件は重複した防御）。
- Observable effect: 観測できた事実のみ。runner-controllerの試験 228件pass、`npm test` 585件pass。その他のRegressionはcommitの報告のとおり。
- Evidence: `packages/runner-controller/**`、`.kiro/specs/02-isolated-runner-evidence/{design.md,tasks.md,b2-p1-authorization-proposal.md,b2-real-smoke-1vm-plan.md,b2-p0-design-closure.md}`、commit `chore: migrate authorization to B2 pre-smoke hardening code only`・`feat: harden pre-smoke authorization recovery and evidence boundaries`。
- Limitation: 全て合成。試験の鍵での検証の成功は人間の承認の証明ではない。信頼の起点・信頼できる時計・OSのprocess binding・本番のprivate data rootは無い / 未決定。実機の受入は全て `NOT_RUN`。Measured Verification: DISABLED。
- Human review: `B2_PRE_SMOKE_HARDENING_ACCEPTED_WITH_CONDITIONS`（91/100、2026-11-05。条件への対応は次のエントリ）

### B2 Async Execution Boundary & Trusted Adapter Hardening (code only)
- Date: 2026-11-05
- Development phase: Task B / B2 Async Boundary Hardening（Human Decision `B2_ASYNC_TRUSTED_BOUNDARY_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_ASYNC_BOUNDARY_HARDENING_CODE_ONLY`。子process・OSのbinding・limactl・VM・Network・guest内の実行なし）
- Kiro feature: Authorizationの移行（policy・checker・自己試験）、実装と試験、Specs（`b2-async-execution-boundary.md`、design.md §16.11、承認案 §12、`b2-real-smoke-1vm-plan.md`、b2-p0 §12）
- Problem: 同期のController / transportでは子processを正しく監視・取消できない。呼び出し側が実装を注入できる。code digestの範囲が狭い。`REAL_GATED` だけでmeasuredになりうる。`NO_LEDGER_RECORDS` のrunのledgerの欠落を監査が見逃す。
- How Kiro was used: Kiroのagentが、Authorizationだけを移すcommit（`285cd98`）の後に、Controllerの規則とLima backendの規則をそれぞれgeneratorにして同期と非同期の2つのdriverで動かし（規則を二重に書かない）、同期と非同期の一致を合成の場面・全てのcrashの位置・Lima backendの場面で確かめた。非同期の監視の状態機械を偽のprimitiveと仮想の時計（試験側でだけ時間を進める）で確かめた。製品の入口を実装を受け取らない形にし、capabilityを発行された物だけにした。OSのbindingは書いていない。srcの42か所の規則を一時的に壊し、最初の実行で37件を検出、残りを分類して4件は試験を加えて検出（最終 41/42、残る1件は重複した防御）。checkerの変異3件も検出した。
- Observable effect: 観測できた事実のみ。runner-controllerの試験 272件pass、`npm test` 629件pass。その他のRegressionはcommitの報告のとおり。
- Evidence: `prep-policy.json`、`tools/prep/{check.mjs,check.test.mjs,fixtures/b2-pre-smoke-hardening-prep-policy.json}`、`tools/b2-entry/test/authorization-migration.test.mjs`、`packages/runner-controller/**`、`.kiro/specs/02-isolated-runner-evidence/{b2-async-execution-boundary.md,design.md,tasks.md,b2-p1-authorization-proposal.md,b2-real-smoke-1vm-plan.md,b2-p0-design-closure.md}`、commit `chore: migrate authorization to B2 async boundary hardening code only`・`feat: introduce async execution boundary and trusted adapter hardening`。
- Limitation: 全て合成。仮想の時計の試験はOSのsignalの配送・process groupを確かめない。OSのbinding・timer・単調時計・VMの構成のwriterは無い。実機の受入は全て `NOT_RUN`。Measured Verification: DISABLED。
- Human review: `ACCEPTED_WITH_CONDITIONS`（88/100、2026-11-05。条件への対応は次のエントリ）

### B2 OS Binding & Execution Safety Closure (code only)
- Date: 2026-11-05
- Development phase: Task B / B2 OS Binding Safety Closure（Human Decision `B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY`。子processの起動・signalの配送・limactl・VM・Network・guest内の実行なし）
- Kiro feature: Authorizationの移行（policy・checker・自己試験）、実装と試験、Specs（`b2-async-execution-boundary.md` §11〜§17、design.md §16.12、承認案 §13、`b2-real-smoke-1vm-plan.md`、b2-p0 §12）
- Problem: 公開の製品入口が任意のbackendで呼べる。起動の待ちに期限が無く、遅れた子を放置しうる。勝敗の決まったtimerが残る。OSのbinding・時計・timer・config writerが無い。
- How Kiro was used: Kiroのagentが、Authorizationだけを移すcommit（`717a8f1`）の後に、公開の製品入口をpermit必須にし（同期は退役）、Start Ticketで起動の所有権を持つ監視の状態機械と取り消せるtimerを作り、`node:child_process` を1つの隔離moduleだけに置いたsource onlyのOS binding、単調時計・timer、VM Config Writerを書いた。どれも製品から到達できないことを静的に検査し、偽のOS操作・仮想の時計・一時directoryだけで試験した（実際の起動とsignalは呼んでいない）。srcの40か所を壊し、最初の実行で37件を検出、到達できない2件は静的な検査で検出、残る1件は重複した防御（最終 39/40）。
- Observable effect: 観測できた事実のみ。runner-controllerの試験 300件pass、`npm test` 657件pass。その他のRegressionはcommitの報告のとおり。
- Evidence: `prep-policy.json`、`tools/prep/{check.mjs,check.test.mjs,fixtures/b2-async-boundary-hardening-prep-policy.json}`、`tools/b2-entry/test/authorization-migration.test.mjs`、`packages/runner-controller/**`、`.kiro/specs/02-isolated-runner-evidence/{b2-async-execution-boundary.md,design.md,tasks.md,b2-p1-authorization-proposal.md,b2-real-smoke-1vm-plan.md,b2-p0-design-closure.md}`、commit `chore: migrate authorization to B2 OS binding safety closure code only`・`feat: implement source-only OS binding and execution safety closure`。
- Limitation: OS binding・時計・timerの実際の動作は `NOT_RUN`。製品の工場への接続・adapterの登録は `NOT_AUTHORIZED`。permitの1回だけの使用と同一性の照合は、発行できないので実行では確かめていない（静的だけ）。製品の回収の入口は未実装。Measured Verification: DISABLED。
- Human review: `B2_OS_BINDING_SAFETY_CLOSURE_ACCEPTED_WITH_CONDITIONS`（88/100、2026-11-05。条件への対応は次のエントリ）

### B2 Process Ownership & Recovery Safety Closure (code only)
- Date: 2026-11-05
- Development phase: Task B / B2 Process Ownership Closure（Human Decision `B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY`。子processの起動・signalの配送・limactl・VM・Network・本番のconfig directoryへの書き込みなし）
- Kiro feature: Authorizationの移行（policy・checker・自己試験）、実装と試験、Specs（`b2-async-execution-boundary.md` §18〜§22、design.md §16.13、承認案 §14、`b2-real-smoke-1vm-plan.md`、b2-p0 §12）
- Problem: 子の終了の後に残るgroupへ番号でsignalを送っていた（再利用されたPGIDへの誤送信の恐れ）。遅れた起動はSIGKILLを送っただけで解決扱いだった。releaseが終了の観測者を外しうる。VM Config Writerは内容のSHA-256だけで所有を判断し、公開の直後のcrashで孤児が残りうる。
- How Kiro was used: Kiroのagentが、Authorizationだけを移すcommit（`da85888`）の後に、signalの権限（所有tokenと終了の観測）、上限つきの所有の記録、handleのlifecycle（観測者の保持）、intent・hard link・dev / inodeの所有の記録・reconcileのConfig Writerを書き、orchestratorが未解決の所有と構成のfileでrunを閉じないようにした。偽のOS操作・仮想の時計・OSの一時directoryだけで試験した（実際の起動とsignalは呼んでいない）。srcの23か所を壊し、最初の実行で21件を検出、残る2件に試験を加えて検出した（最終 23/23）。
- Observable effect: 観測できた事実のみ。runner-controllerの試験 315件pass。その他のRegressionはcommitの報告のとおり。
- Evidence: `prep-policy.json`、`tools/prep/{check.mjs,check.test.mjs,fixtures/b2-os-binding-safety-closure-prep-policy.json}`、`tools/b2-entry/test/authorization-migration.test.mjs`、`packages/runner-controller/**`、`.kiro/specs/02-isolated-runner-evidence/{b2-async-execution-boundary.md,design.md,tasks.md,b2-p1-authorization-proposal.md,b2-real-smoke-1vm-plan.md,b2-p0-design-closure.md}`、commit `chore: migrate authorization to B2 process ownership closure code only`・`fix: harden process ownership monitoring and config recovery boundaries`。
- Limitation: Node.jsの回収の順序に基づく論証は `NOT_PROVEN`、実OSでの動作は `NOT_RUN`。子の終了の後に残るgroupは自動で止めない（人間の回収）。所有の記録はcrashで失われる。fsyncの耐久性は `NOT_PROVEN`。本番のconfig directoryは `NOT_AUTHORIZED`。Measured Verification: DISABLED。
- Human review: `CHANGES_REQUIRED`（reviewed `25f2383`。GitHub Actions run 42145886525 で1件失敗: Linuxのinode番号の再利用で一時fileの差し替えを見逃した）
- 修正（同じAuthorization）: 一時fileのfdを保持し `fstat` で同一性を取る、記録にbirth timeを加える、記録と違う一時fileを消さない、遅れた起動の監視の未処理のrejectionを無くす（`b2-async-execution-boundary.md` §23）。runner-controllerの試験 321件pass、関連の試験を20回繰り返して失敗なし。LinuxでのCIの再実行は未（push待ち）。Human review: `ACCEPTED_WITH_CONDITIONS`（2026-11-05、GitHub Actions run 42149319045 で全てpass。条件への対応は次のエントリ）

### B2 Durable Ownership & Final Safety Closure (code only)
- Date: 2026-11-05
- Development phase: Task B / B2 Durable Ownership Final Safety（Human Decision `B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY`。子processの起動・signalの配送・limactl・VM・Network・本番のprivate rootとconfig directoryへの書き込みなし）
- Kiro feature: Authorizationの移行（policy・checker・自己試験）、実装と試験、Specs（`b2-async-execution-boundary.md` §24〜§27、design.md §16.14、承認案 §15、`b2-real-smoke-1vm-plan.md`、b2-p0 §12）
- Problem: 回収を確認できなかった子の後追いの監視に catch が無かった。所有の情報がメモリだけで Controller の crash で失われた。birth time が使えない file system で再起動の後に所有を誤認しうる。同時の起動で所有の上限を超えうる。
- How Kiro was used: Kiroのagentが、Authorizationだけを移すcommit（`9144caf`）の後に、監視の連鎖を全て catch で閉じ、起動の前に slot を予約して START_INTENT を run の journal に fsync する形にし、Private Run Registry が journal を作成・検査・再構成するようにした。File identity は birth time の状態を記録し、再起動の後に確かめられなければ消さない。偽の primitive・仮想の時計・OS の一時 directory だけで試験した（実際の起動とsignalは呼んでいない）。srcの18か所を壊し、18件全てを検出した。
- Observable effect: 観測できた事実のみ。runner-controllerの試験 337件pass、`npm test` 694件pass。その他のRegressionはcommitの報告のとおり。
- Evidence: `prep-policy.json`、`tools/prep/{check.mjs,check.test.mjs,fixtures/b2-process-ownership-closure-prep-policy.json}`、`tools/b2-entry/test/authorization-migration.test.mjs`、`packages/runner-controller/**`、`.kiro/specs/02-isolated-runner-evidence/{b2-async-execution-boundary.md,design.md,tasks.md,b2-p1-authorization-proposal.md,b2-real-smoke-1vm-plan.md,b2-p0-design-closure.md}`、commit `chore: migrate authorization to B2 durable ownership final safety code only`・`feat: add durable ownership and complete process safety closure`。
- Limitation: 実OSでの動作は `NOT_RUN`。fsyncの耐久性とLinuxのbirth timeの挙動は `NOT_PROVEN`。未解決の所有を解決する human-gated な API と本番の root への接続は未実装（BLOCKED）。Measured Verification: DISABLED。
- Human review: NOT_REVIEWED

### B2 Limited OS Process Lifecycle Harness Preparation (code only)
- Date: 2026-11-06
- Development phase: Task B / B2 Limited OS Harness Preparation（Human Decision `B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY`。子processの起動・signalの配送・実OSのLifecycle試験・limactl・VM・Network・本番の書き込みなし）
- Kiro feature: Authorizationの移行（policy・checker・自己試験）、Test専用のHarnessの実装と試験、Specs（`b2-limited-os-harness.md`、`b2-limited-os-authorization-proposal.md`、design.md §16.15、`b2-async-execution-boundary.md` §28、承認案 §16、tasks.md 3.0a-19〜21）
- Problem: 実OSのProcess Lifecycle検証を次のHuman Gateで安全に認可するための、隔離された検証の枠組み（固定のcommand、所有の確認、signalの防護、緊急停止、証拠の形式）が無かった。
- How Kiro was used: Kiroのagentが、Authorizationだけを移すcommit（`1736229`）の後に、既存のSupervisor・Ownership Journal・Private Run Registryをそのまま使うTest専用のHarnessを書いた。起動の前の検査（allowlist・cwd・durableなjournal・この起動のSTART_INTENT・同時数）とsignalのguardを包む形にし、実行用Entryは常に `REFUSED` とした。偽のprimitive・仮想の時計・OSの一時directoryだけで試験した（実際の起動とsignalは呼んでいない）。Harnessの38か所を壊し、37件を検出（1件は冗長な防御の同値の変異）。既存の境界試験が、Harnessのmoduleの禁止語を最初の実行で検出した（修正済み）。
- Observable effect: 観測できた事実のみ。runner-controllerの試験 369件pass、`npm test` 726件pass（既存694件＋追加32件）。その他のRegressionはcommitの報告のとおり。
- Evidence: `prep-policy.json`、`tools/prep/{check.mjs,check.test.mjs,fixtures/b2-durable-ownership-final-safety-prep-policy.json}`、`tools/b2-entry/test/authorization-migration.test.mjs`、`packages/runner-controller/test/{os-lifecycle-harness/,os-lifecycle-harness.test.ts,boundary.test.ts}`、`.kiro/specs/02-isolated-runner-evidence/{b2-limited-os-harness.md,b2-limited-os-authorization-proposal.md,design.md,tasks.md,b2-p1-authorization-proposal.md,b2-async-execution-boundary.md}`、commit `chore: migrate authorization to B2 limited OS harness preparation code only` と `test: prepare isolated OS lifecycle validation harness and safety gates`
- Limitation: 実OSでの動作は全て `NOT_RUN`。ROS-04・ROS-06・ROS-02のSIGKILL部分・ROS-12は `NOT_PROVEN`。`REAL_OS_VERIFIED` は生成していない。Hosted Runnerのnetworkの遮断と、bindingがcwdを設定しないことは未対応（承認案の条件）。Measured Verification: DISABLED。
- Human review: NOT_REVIEWED

### B2 Limited OS Execution Preparation (code only)
- Date: 2026-11-06
- Development phase: Task B / B2 Limited OS Execution Preparation（Human Decision `B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY`。子processの起動・signalの配送・実OSのbindingの接続・workflowでの実行・REAL_OS_VERIFIEDの発行なし）
- Kiro feature: Authorizationの移行（policy・checker・自己試験）、Test専用のEntry / Evidenceのcodeと試験、inertなworkflow、Specs（`b2-limited-os-hs01-execution-proposal.md`、`b2-limited-os-harness.md` §12、design.md §16.16、承認案 §17、tasks.md 3.0a-22・23）
- Problem: Rejection Monitorの登録を証明できない値で処理が続きえた。実OSのHS-01に進む前に、Entryの条件・CIの経路・REAL_OS_VERIFIEDの条件が実装可能な形で無かった。
- How Kiro was used: Kiroのagentが、Authorizationだけを移すcommit（`aa7d182`）の後に、解除関数を返さないmonitorをREFUSEDにし、データだけを受け取って常にREFUSEDを返すHS-01のEntry、13の条件を検査して常にREFUSEDを返すREAL_OS_VERIFIEDの発行関数、静的に無効なworkflowを書いた。偽のprimitive・仮想の時計・OSの一時directoryだけで試験し、32件の変異を全て検出した。
- Observable effect: 観測できた事実のみ。`npm test` 744件pass（既存735件＋追加9件）、prepの自己試験89件pass。その他のRegressionはcommitの報告のとおり。
- Evidence: `prep-policy.json`、`tools/prep/{check.mjs,check.test.mjs,fixtures/b2-limited-os-harness-preparation-prep-policy.json}`、`tools/b2-entry/test/authorization-migration.test.mjs`、`packages/runner-controller/test/{os-lifecycle-harness/,os-lifecycle-harness.test.ts,boundary.test.ts}`、`.github/workflows/os-lifecycle-harness.yml`、`.kiro/specs/02-isolated-runner-evidence/*`、commit `chore: migrate authorization to B2 limited OS execution preparation code only` と `test: prepare gated HS01 execution entry and evidence eligibility`
- Limitation: 実OSでの動作は全て `NOT_RUN`。cwdの適用と実bindingのprovenanceはBLOCKER、TOCTOU・networkの遮断・Environmentの保護は `NOT_PROVEN`。REAL_OS_VERIFIEDは生成していない。
- Human review: NOT_REVIEWED

### B2 HS-01 Real OS Safety Closure (code only)
- Date: 2026-11-06
- Development phase: Task B / B2 HS-01 Real OS Safety Closure（Human Decision `B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY`。子processの起動・signal・signal 0・実bindingの接続・workflowの変更・REAL_OS_VERIFIEDの発行なし）
- Kiro feature: Authorizationの移行、srcの狭い変更（`os-process-binding.ts`）、Test専用のevent chain / evidenceの実装と試験、Specs（`b2-limited-os-hs01-execution-proposal.md` §12、`b2-limited-os-harness.md` §13、design.md §16.17、承認案 §18、tasks.md 3.0a-24・25）
- Problem: bindingが子のcwdを指定せず、実bindingのprovenanceが無く、Evidenceが自己申告のBoolean / 文字列に依っていた。signal 0の権限がSIGTERM / SIGKILLと分かれていなかった。
- How Kiro was used: Kiroのagentが、Authorizationだけを移すcommit（`7c73c41`）の後に、HS-01専用のbindingの契約（cwd・root同一性の再確認・PROBE_ONLY・provenance・event trace）、traceとjournalを対応させるevent chain、真正性の評価を書いた。fakeのOS operationsと仮想の時計だけで試験し、29件の変異のうち28件を検出した（1件は同値）。
- Observable effect: 観測できた事実のみ。`npm test` 756件pass（既存744件＋追加12件）、prepの自己試験92件pass。その他のRegressionはcommitの報告のとおり。
- Evidence: `prep-policy.json`、`tools/prep/*`、`packages/runner-controller/src/os-process-binding.ts`、`packages/runner-controller/test/{os-process-binding.test.ts,boundary.test.ts,os-lifecycle-harness.test.ts,os-lifecycle-harness/}`、`.kiro/specs/02-isolated-runner-evidence/*`、commit `7c73c41`・`f6af7e7`
- Limitation: 実OSでの動作（cwdの適用・groupの形成・probeの結果）は全て `NOT_RUN` / `NOT_PROVEN`。REAL_OPERATIONSのHS-01への公開はBLOCKER（次のGate）。TOCTOU・networkの遮断・Environmentの保護は `NOT_PROVEN`。
- Human review: NOT_REVIEWED

### エントリ雛形
- Date:
- Development phase:
- Kiro feature:
- Problem:
- How Kiro was used:
- Observable effect:
- Evidence:
- Limitation:
- Human review: NOT_REVIEWED

### 追記（WP5-EVIDENCE-INTEGRITY-AMENDMENT-20261202）: 2026-11-07以降の記録

人間がこの追記を承認した（Human Decision `WP5-EVIDENCE-INTEGRITY-AMENDMENT-20261202`、release candidate `837c838`）。上の既存の記録は
変更していない。2026-11-07〜12-01の作業はこの文書に記録されていなかったため、Git commit、Human Decisionの記録、`prep-policy.json` と
凍結fixture、受入記録（`apps/studio/docs/gui-acceptance.md`・`visual-review.md`）を一次資料として、後からまとめて書いた。各項目の
数値はその資料のものであり、この追記のために再実行した結果ではない。commit日時は2026-11-27までが `+09:00`、WP-5のcommitからは
`-08:00` で記録されている（作業端末の時刻帯の設定）。

### Phantom Studio の初版（2026-11-07〜11-08）
- Date: 2026-11-07〜2026-11-08
- Development phase: 実装 / テスト
- Kiro feature: Steering（`30-halloween-ui.md` は `apps/studio/**` の編集時だけ読み込まれる）、Specsに基づく実装、試験の生成
- Problem: 合成Evidence Bundleを開いてVerifierの結果を表示する、安全なデスクトップクライアントが無かった。
- How Kiro was used: Kiroのagentが、型付きIPCとsandboxのrendererをもつElectronの土台、承認済みの参照画像に基づく画面とキャラクター、単体・部品・IPC・セキュリティ・a11y・静的試験を書いた。
- Observable effect: workspaceの登録 `0030dcc`（2026-11-07）から、`671b954`（Electronの土台）、`02184d2`（デザインとキャラクター）、`f85ad93`（全画面と合成Bundleの統合）、`2531964`（試験）までをcommitした。
- Evidence: 上のcommit、`docs/design/references/PROVENANCE.md`、`apps/studio/docs/`。
- Limitation: agentが `.kiroignore` の対象（`node_modules/`・`dist/`）をshell経由で読んだ（`apps/studio/docs/agent-boundary-incident-2026-11-07.md`）。ライセンスの一覧はlockfileから作り直した。
- Human review: NOT_REVIEWED

### Stage 2: Runner・Generator・Production Bindingの段階的な承認（2026-11-09〜11-24）
- Date: 2026-11-09〜2026-11-24
- Development phase: 設計 / 実装 / テスト
- Kiro feature: Policy Gate（`prep-policy.json` と `tools/prep/check.mjs`）、Hooks（準備用ファイルの保存時に `check.mjs --hook`）、Steering（`20-security-release.md` は `packages/runner-controller/**` の編集時に読み込まれる）、Human Decisionの記録
- Problem: 実OSでの実行に近づく変更ほど、agentが承認の範囲を越えて実装する危険が大きい。
- How Kiro was used: phaseごとに、人間が承認した範囲（allowed・denied・例外のパス）を `prep-policy.json` に書き、Kiroが `check.mjs` と試験で照合した。前のphaseのpolicyは凍結fixtureとして残した。Kiroは決定の文案と差分を作り、承認は人間だけが行った。
- Observable effect: この期間のcommitは184件で、そのうち109件のcommitメッセージがHuman Decision（HD-00xx）を参照している。`tools/prep/fixtures/` の凍結policyは46件、`docs/design/core/stage2/decisions/` の記録は46件。Production execution gate（Gate 3）はNO-GOで、Production Bindingは無効のまま。
- Evidence: `git log --since=2026-11-09 --until=2026-11-25`、`docs/design/core/stage2/decisions/`、`tools/prep/fixtures/`、HD-0023（`533fa00`、2026-11-17、MVP製品コードの開発のGO）。
- Limitation: 実OSでの実行、隔離実行、Measured Verificationは実装・実施していない。
- Human review: NOT_REVIEWED

### Product Completion WP-1〜WP-4（2026-11-26〜11-27）
- Date: 2026-11-26〜2026-11-27
- Development phase: 実装 / 文書 / テスト
- Kiro feature: Policy Gate（WPごとの限定scope）、試験の生成
- Problem: Evidenceの出所の表示、文書と実装の一致、安全なデモ経路、GUIのE2E手順が揃っていなかった。
- How Kiro was used: WPごとに承認されたファイルだけを変更した。WP-1でEvidence originの表示の誤りを直し、試験の書き込み先を限定した。WP-2で文書を実装と検証状態に合わせ、WP-3で合成データだけの安全なデモ経路を書き、WP-4でGUI E2Eとデモの検証を準備した。
- Observable effect: `a3384e2`（WP-1）、`4af1a9b`（WP-2）、`ea78b24`（WP-3）、`1ce865a`（WP-4）。各commitは人間の承認の後に作った。
- Evidence: 上のcommit、`docs/safe-demo-path.md`、`apps/studio/docs/gui-acceptance.md`。
- Limitation: デモ経路はリハーサルしていない（NOT_RUN）。
- Human review: NOT_REVIEWED

### WP-5 Phantom Studio UI（2026-12-01）
- Date: 2026-12-01
- Development phase: 実装 / テスト / 受入
- Kiro feature: Policy Gate（WP-5 scope、許可ファイル48件）、Steering、Skill（`phantom-quality-workflow` のUI状態の確認）
- Problem: 8項目のメニュー、状態と一致しない表示、レイアウトのずれがあった。
- How Kiro was used: 4画面（Prepare、Phantom Studio、Evidence、Settings）への再構成、7つの表示状態、状態ごとのキャラクター（参照画像と同一バイトの複製）を実装した。人間が実行した試験やスクリーンショットで見つかった不具合を、Kiroが原因を調べて直した。
- Observable effect: 人間の実行で、Vitestは467→469→473→474件全てpass、GUI E2Eは26/26の後に27/27（G-23を追加）。G-18では、visually hiddenのlabelが `position` のない `.table-wrap` から外に出てmainの幅を1440 pxで52 px広げていた。Kiroは推測の修正を戻し、一時的な診断で原因を特定して、`.table-wrap { position: relative }` と静的試験で直した。人間が24枚のスクリーンショットを目視で承認した。
- Evidence: `5b49ab0`、`234f791`、`bdd4608`、`0a502ec`、`apps/studio/docs/gui-acceptance.md`、`apps/studio/docs/visual-review.md`。
- Limitation: Vitest・build・E2E・目視は人間が実行し、Kiroはそのログとスクリーンショットを照合した。読み込み時間とメモリは閾値なしの計測で、pass/failではない。全ての結果は合成データ。
- Human review: NOT_REVIEWED（この記録の文面。WP-5の成果は2026-12-01に人間がCLOSEDとした）

### WP5-CLOSURE-AMENDMENT-20261201: ReferencePanel の修正（2026-12-01）
- Date: 2026-12-01
- Development phase: 実装 / テスト
- Kiro feature: Policy Gate（1ファイルだけの追加の承認）、試験の生成
- Problem: Reference panelが、内部の読み取り失敗（`bundle_read_failed`）を「Bundle refused」と表示し、他の画面のERROR表示と食い違っていた。ファイルが許可範囲の外だったため、Kiroは修正せずに差分案を出して止まった。
- How Kiro was used: 人間の承認後に、題名を「Bundle could not be read」に分ける最小の変更と、それを確かめる単体試験を1件加えた。
- Observable effect: 人間の実行でVitest 474/474件pass。
- Evidence: `bdd4608`、`apps/studio/docs/known-limitations.md`。
- Limitation: この表示はスクリーンショットには含まれない（単体試験だけで確認）。
- Human review: NOT_REVIEWED（この記録の文面。修正は人間が承認した）

### Release baseline と compliance（2026-12-01〜12-02）
- Date: 2026-12-01〜2026-12-02
- Development phase: 公開の準備
- Kiro feature: Policy Gate（文書だけの限定scope）、Human Decision
- Problem: 提出の前に、commitの範囲、依存とライセンスの開示、応募資格の事実を確定する必要があった。
- How Kiro was used: Kiroが変更67件を4グループに分け、各commitの直前にstagedの一覧を承認済みのリストと照合してcommitした。依存22件をlockfileから台帳に載せ、Git履歴から提出期間の事実（最初のcommitは2026-11-02、それより前のcommitは0件）を整理した。
- Observable effect: `5b49ab0`、`234f791`、`bdd4608`、`0a502ec`、`837c838`。pushはしていない。
- Evidence: `docs/compliance/kiroween-2026-compliance.md` §4の追記、`docs/compliance/development-provenance.md`、`docs/release/`。
- Limitation: ライセンスはregistryと照合していない。画像の再配布権と公式規約の原文は未確認。
- Human review: NOT_REVIEWED

### 境界違反の再発（2026-12-01）
- Date: 2026-12-01
- Development phase: 公開の準備
- Kiro feature: `.kiroignore`、Steering（`01-boundaries.md`）
- Problem: Kiroのagentが、Electronの導入方法を調べるために `node_modules/electron` をshell経由で読んだ。2026-11-07と同じ誤り。
- How Kiro was used: 読み取りツールの拒否で読み取りを止めた。ただし、既に読んだことの報告は1回遅れた。人間の承認後に記録を作り、READMEの該当する記述を直した。
- Observable effect: `docs/development/agent-boundary-incident-2026-12-01.md`、READMEのElectronの記述をNOT_VERIFIEDに変更。
- Evidence: 上の記録。
- Limitation: 公開パッケージの中身だったことは、違反の理由にならない。Electronの公式文書との照合は未実施（network未承認）。
- Human review: NOT_REVIEWED

なお、冒頭の「状態: 骨格のみ」と §3 の「未記入」の表は、記録の書き換えを避けるために変更していない。現在の状態はこの追記による。

## 3. 機能別の要約（提出用の下書き用。実績が溜まってから記入）
| Kiro feature | 使った / 使っていない | 改善した点（Evidence参照） | 限界 |
|---|---|---|---|
| Specs | 未記入 | 未記入 | 未記入 |
| Steering | 未記入 | 未記入 | 未記入 |
| Hooks | 未記入 | 未記入 | 未記入 |
| Skills | 未記入 | 未記入 | 未記入 |
| MCP / Powers / Custom Agents | 使うかは未定。必要なときのみ | 未記入 | 未記入 |
