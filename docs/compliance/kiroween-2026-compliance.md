# Kiroween 2026 Compliance Gate

状態（2026-11-26更新）: 各Gateの現状は下記のとおり。提出要件（HACK-02 Working Application、動画、公開リポジトリでの確認など）は未達成。評価結果・提出内容は確定していない。
現在の実装の承認は `prep-policy.json` だけで決まる。このGateの完成は製品実装の承認ではない。

## 正式決定（人間レビュー済み）
本書の下記は、人間レビューで確定した決定に基づく。変更は別レビュー。

1. Provenance: 準備資料とproduct implementationを分離する。準備資料の日付をproduct implementation開始日として扱わない。開始日はTask A開始時にGit履歴で確定する。不明な過去日時は推測で記載しない。
2. Category: Primary は Costume Contest。理由は、Phantom/ghost conceptとHalloween UIが製品機能と自然に統合されているため。Frankensteinはsecondary candidateとして記録するが、現時点ではCostume Contestを第一候補とする。
3. Bonus prizes:
   - 狙う: Best Demo / Bonus Blog Prize / Social Blitz Prize
   - 狙わない: Best Kiro Crew App（製品設計上Crewが必要になった場合のみ再評価）
   - 主張しない: Startup / Student / Ghost of Kiroween Past（適格性が未確認のため）
   - 各ボーナスの条件（公式原文）: Social Blitzは、提出期間中に `#KiroweenHackathon26` で始まる投稿を行う。Bonus Blogは、提出期間中に第三者ブログへ公開し、Kiroween 2026の一環と明記する。Best Demoは、Presentation基準の最高得点かつ総合スコア上位10%の提出が対象。
4. License: Apache-2.0 を採用。リポジトリルートに `LICENSE`（標準テキスト）を配置済み。GitHub上の検出表示は公開後に確認する（NOT_RUN）。
5. Public repository policy:
   - 公開: `.kiro/`, `docs/baseline/`, `docs/compliance/`, product source, tests, setup/run instructions
   - 非公開: `docs/preparation/local-readiness.md`, local environment information, raw logs, `.prep-private/`, `docs/worklog/current.md`
   - `KIT-CONTENTS.sha256` は必須ではないため、初回公開対象から除外する。
   - 上記の非公開項目は `.gitignore` で除外済み（`.kiro/` は除外していない）。
6. Kiro Evidence: `local-readiness.md` は公開しない。公開用に `docs/development/kiro-usage-evidence.md` を用意し、Specs / Steering / Hooks / Skills等が実際の開発品質にどう影響したかをEvidenceとして記録する。秘密、絶対パス、machine ID、profile ARN、local environment固有情報は含めない。

## 0. 根拠と前提
- 一次資料: Kiroween 2026 Official Rules（https://kiroween.devpost.com/rules）。2026-11-02に原文を取得して該当節を確認した。
- 規則本文が優先。本書は要約であり、解釈が分かれる点は原文と人間の判断に戻す。ルールが更新された場合は再確認する（「重要な変更は参加者へ通知される」旨の記載あり）。
- Submission Period: 2026-10-30 09:00 PT 〜 2026-12-04 14:00 PT。
  日本時間への換算（作業者の計算。原文には無い）: 開始は 2026-10-31 01:00 JST、終了は 2026-12-05 07:00 JST。
- Judging Period: 2026-12-16 〜 2027-01-29（参考）。
- 提出前に確認すべき公式の要点:
  - New Projects Only: 提出期間開始後に新規作成。frameworks・libraries・starter templatesは使えるが、それ以外の既存コード・既存作業を含める場合は開示が必要。
  - Third Party Integrations: 第三者SDK・API・データは利用条件・ライセンスに従って使用する権利が必要。
  - Kiroの利用が不十分な場合は失格になり得る（審査員の裁量）。
  - Categories: Resurrection / Frankenstein / Skeleton Crew / Costume Contest。Skeleton Crewは別々の2アプリを2つの別フォルダーで要求する。
  - 提出物: 動作するアプリのURL、テキスト説明、3分未満の公開YouTube動画、公開GitHubリポジトリ（GitLab・Bitbucket不可）、Kiro利用の説明、カテゴリ。英語またはその翻訳。

## 1. Gateの運用方式
各Gateは「設計 → 実装 → テスト → 公開」の4工程で確認する。後から一括確認はしない。
状態語: PASS / PASS（範囲限定） / FAIL / BLOCKED / NOT_RUN。根拠のないPASSは付けない。
Gateの合否を都合よく変えるために、基準・Evidence要件を後から緩めない。変更は別レビュー。

| 工程 | 毎回やること |
|---|---|
| 設計 | 新規依存・素材・外部APIを導入する前に第三者台帳（§4）へ記入し、ライセンスを確認する |
| 実装 | 製品コードを書く前に承認済みタスクと開始日時を記録する。コミットは小さく、出所を説明できる単位にする |
| テスト | 合成/公開データのみ。実認証情報を要求しない。結果と未実施を記録する |
| 公開 | 公開前チェック（§3の各Gateの公開欄）を人間レビュー後に実施する。自動公開しない |

## 2. HACK-01〜10

### HACK-01 New Project / Provenance
- 要件: 提出期間前に開始した製品コードを使用しない。開発履歴をGitで追跡する。依存（既存OSS）と自作成果物を区別する。
- 設計: 準備資料と製品コードを `docs/compliance/development-provenance.md` で区別して記録済み。準備資料の日付は製品実装の開始日ではない。
- 実装: product implementation開始日はTask A開始時にGit履歴（最初の製品コミット）で確定する。製品コードの最初のコミット前に人間が開始を承認する。流用元がある場合は開示欄へ記入する。不明な過去日時は推測で書かない。
- テスト: 差分に出所不明のコード・生成物がないかレビューする。
- 公開: コミット履歴が提出期間内であること、履歴の書き換えがないことを確認する。
- Evidence: provenanceファイル、Git履歴、依存台帳。
- 現状（2026-11-26）: 一部Evidenceあり。Git履歴あり（最初の製品コミット `b087c05`、2026-11-02 21:57 JST。README「Provenance and disclosure」）。記録は `docs/compliance/development-provenance.md` とGit履歴。公開時の「提出期間内の履歴・書き換えなし」の確認は NOT_RUN。

### HACK-02 Working Application
- 要件: 最終提出物は動作するソフトウェアアプリケーション。PoC・設計資料だけでは完了にしない。審査員が再現できる起動方法を用意する。
- 実装/テスト: 受入条件はend-to-endで動くこと。デモ動画と同じ操作が実環境で動くこと。
- 公開: クリーン環境で起動手順どおりに起動できる。プラットフォームは対象を明記する。
- Evidence: 起動手順の実行記録（環境・コマンド・終了コード）、動作確認の記録。
- 現状: NOT_RUN。

### HACK-03 Meaningful Kiro Usage
- 要件: 使った数ではなく、何を改善したかをEvidence化する。不要なKiro機能を審査対策のためだけに追加しない。
- 記録対象: Specs、Steering、Hooks、Skills。必要な場合のみMCP / Powers / Custom Agents。
- 記録形式（機能ごと）: 目的 / 使用前の問題 / 使った機能 / 結果と測定可能な差 / 失敗・限界 / 関連ファイル。
- 準備期間の既存Evidence（事実のみ）: Specs（`.kiro/specs/00-project-preparation/`）、Steering、Skill（`phantom-quality-workflow`）、Hooks（準備用2件）。Hooksはexit codeとvalidation outputが未取得で、PASS（範囲限定）。MCPは追加していない。
- 公式のKiro説明の観点: IDE/CLI/Web/Crewの違い、Custom agents、Hooks、Spec駆動、Steering、MCP、Property-based testing、Powers。使っていない機能は「使っていない」と書き、捏造しない。
- 公開用の記録先: `docs/development/kiro-usage-evidence.md`（骨格を作成済み）。`local-readiness.md` は公開しない。準備期間のEvidenceと製品開発Evidenceは別の節に分ける。
- 現状: 一部Evidenceあり。製品開発での改善は NOT_RUN。

### HACK-04 Public GitHub Readiness
- 要件（最終提出時）: 公開GitHubリポジトリ（GitHubのみ）。ソースコード、アセット、setup/run/test手順を含む。
- 公開前: §5のGit準備監査に従い、除外対象を確認する。GitHub作成・push・公開は人間の承認後。
- Evidence: リポジトリURL、READMEの手順、公開前チェックリストの結果。
- 現状（2026-11-26）: NOT_RUN。Gitリポジトリはあるが、現在の作業ブランチは未push。公開状態、公開リポジトリ上のREADME手順、GitHub Actionsの結果は未確認。

### HACK-05 /.kiro Repository Requirement
- 要件: `/.kiro` をリポジトリルートに保持。`/.kiro` とそのサブフォルダーを `.gitignore` しない（失格リスクがあると原文に明記）。Specs / Hooks / SteeringなどのEvidenceを残す。
- 確認方法: `git check-ignore -v` で `.kiro/` 配下の代表ファイルが無視されないことを確認する（初回コミット前と公開前の2回）。
- 現状: `.gitignore` に `.kiro` を無視する記述はない（目視確認）。コミット時の実確認は NOT_RUN。
- 注意: `.kiro/` 配下に秘密を置かない。Hookが実行履歴や生入力を `.kiro/` に書かないか確認する。

### HACK-06 Open Source License
- 要件: 公開前にopen source licenseファイルを配置し、GitHub上で検出可能（リポジトリ上部のAbout）にする。
- 決定: Apache-2.0（人間レビュー済み）。リポジトリルートの `LICENSE` に標準テキストを変更せず配置済み（11,358バイト。公式テキストと同一のサイズ・ハッシュを確認）。
- 依存・素材のライセンスとの両立は、依存導入のたびに台帳（§4）で確認する。Apache-2.0と両立しない依存は人間承認なしに導入しない。
- 著作権表示（Appendixのcopyright行やソースヘッダー）の扱いは未決定（人間判断）。LICENSE本文は変更しない。
- Evidence: LICENSEファイル、GitHubの検出表示、レビュー記録。
- 現状: LICENSE配置は完了。GitHub上での検出表示は NOT_RUN（未確認）。

### HACK-07 Third-party IP / License
- 追跡対象: libraries / frameworks / icons / fonts / datasets / sample code / images / audio / external APIs。
- 各項目の最低記録: name / version / source / license / usage / redistribution concern。構造は§4。
- 規則: 第三者商標・著作物をDemoに含めない（許諾がある場合のみ、その根拠を記録）。バージョンは固定する。新規依存は人間承認。
- 現状（2026-11-26）: 依存あり。直接の依存とライセンスはREADME「License」節と `apps/studio/docs/dependencies-and-licenses.md` に記録。§4の台帳への反映は未確認。

### HACK-08 Judge Reproducibility
- 要件: クリーン環境から起動できる。審査員向け手順をREADMEに集約。テストデータは合成または公開のみ。実認証情報を要求しない。必要なら審査員専用認証情報を提出フォームに記載できる構造にする（公式: 非公開サイトでは認証情報と手順をフォームの専用欄へ記入。審査員等のみ閲覧）。
- 禁止: 実機密データ、利用者固有の絶対パス、ローカルのみの前提。
- Evidence: クリーン環境での起動記録、READMEの手順、使用データの出所一覧。
- 現状: NOT_RUN。

### HACK-09 Submission Readiness
- 準備する項目（すべて英語、または英語訳つき）: category / project description / Kiro usage write-up / GitHub URL / working app URL / demo video URL。
- Category: Costume Contest（Primary。決定済み）。Frankensteinはsecondary candidate。
- Bonus: Best Demo / Bonus Blog Prize / Social Blitz Prize を狙う。Best Kiro Crew Appは狙わない。Startup / Student / Ghost of Kiroween Pastは主張しない。
  - Bonus Blog: 提出期間中に公開し、Kiroween 2026の一環と明記したURLが必要。
  - Social Blitz: 提出期間中に投稿し、`#KiroweenHackathon26` を先頭に置く。Kiroで気に入った点と開発の進め方がどう変わったかを書く。
- 現状: すべての提出物は NOT_RUN。ブログ・投稿は未作成。

### HACK-10 Demo Readiness
- 要件: YouTubeで公開、3分未満、end-to-endの動作を実演、問題 / 対象者 / 解決 / 差別化 / Kiro利用を短時間で理解できる。許諾のない第三者の商標・著作物・音楽を使わない。
- 準備: 台本、使用素材の出所一覧（§4に統合）、字幕/英語。
- Evidence: 動画URL、再生時間、公開設定、素材台帳。
- 現状: NOT_RUN。

## 3. 公開前チェックの共通項目
- 秘密、認証情報、個人パス、ローカルログ、生入力がない。
- `.kiro/` が無視されていない。LICENSEが検出される。README手順でクリーン起動できる。
- 第三者台帳が最新で、未確認項目が残っていない。
- 動画は3分未満・公開・素材の許諾あり。提出物は英語。
- すべて人間のレビュー後。自動で公開・push・提出しない。

## 4. 第三者IP/ライセンス台帳（テンプレート）
新規依存・素材・外部APIの導入前に1行追加する。

| 種別 | name | version | source(URL) | license | usage(どこで何に) | redistribution concern | 確認者/日付 | 状態 |
|---|---|---|---|---|---|---|---|---|
| (例) library | — | — | — | — | — | — | — | NOT_RUN |
| library（runtime） | canonicalize | 5.1.0（exact） | https://registry.npmjs.org/canonicalize/5.1.0 、https://github.com/erdtman/canonicalize | Apache-2.0（registry metadata） | `packages/verifier-core` のJCS（RFC 8785）正規化のみ。RFC 8785 Appendix GでJavaScript実装として掲載 | 直接dependency 0件（metadataに`dependencies`なし）。`bin`あり（使わない）。`engines.node >=22` | Kiro agent / 2026-11-02（metadata確認、install後にlockfile確認）。人間未確認 | INSTALLED（lockfile固定。2026-11-02追記） |
| library（dev） | typescript | 5.9.3（exact） | https://registry.npmjs.org/typescript/5.9.3 | Apache-2.0（registry metadata） | `npm run typecheck`（noEmit）のみ | 直接dependency 0件。7.0.2は20件のplatform別optional依存を持つため採らなかった | Kiro agent / 2026-11-02（metadata確認、install後にlockfile確認）。人間未確認 | INSTALLED（lockfile固定。2026-11-02追記） |
| library（dev） | @types/node | 26.6.6（exact） | https://registry.npmjs.org/@types/node/26.6.6 | MIT（registry metadata） | typecheck用の型定義のみ | 直接dependency 1件（`undici-types ~8.9.0`）。lockfileで8.9.0に固定 | Kiro agent / 2026-11-02（metadata確認、install後にlockfile確認）。人間未確認 | INSTALLED（lockfile固定。2026-11-02追記） |
| library（dev・transitive） | undici-types | 8.9.0（lockfileで固定） | https://registry.npmjs.org/undici-types/-/undici-types-8.9.0.tgz | MIT（lockfile） | @types/node の依存。型定義のみ | 直接dependency 0件 | Kiro agent / 2026-11-02（lockfile確認）。人間未確認 | INSTALLED |

依存の状態（2026-11-02）: metadataは取得できたが、`npm install` は作業環境のnetwork遮断（registryの名前解決失敗）で実行できなかった。lockfileでの固定は未確認。迂回（tarballの手動取得など）はしていない。
追記（2026-11-02）: 人間がsandboxで `registry.npmjs.org` へのnetwork accessを許可した後、`npm install --ignore-scripts --save-exact` で導入した（exit 0、5 packages。内訳は上記4件とworkspace link `@phantom-repro/verifier-core`）。`package-lock.json`（lockfileVersion 3）で、直接依存3件のresolved versionとintegrityは事前に取得したregistry metadataと一致した。推移的依存はundici-types 8.9.0の1件だけで、@types/node 26.6.6のmetadataにある `~8.9.0` の範囲内（undici-typesのmetadataは事前取得していない）。想定外の依存は無かった。

種別: library / framework / icon / font / dataset / sample code / image / audio / external API / generated asset(AI生成物は生成元の利用条件も記録)。
外部APIは、利用条件・費用・認証情報の要否・審査員の再現性への影響を併記する。

### 追記（2026-12-01、WP5-RELEASE-COMPLIANCE-AMENDMENT-20261201）: Release baseline `0a502ec` の台帳

人間がKiroween 2026の提出準備として、この台帳の追記を承認した（Human Decision `WP5-RELEASE-COMPLIANCE-AMENDMENT-20261201`）。
上の既存の行は変更しない。根拠は `package-lock.json` の `license` 欄、同梱のライセンス文、
[`apps/studio/docs/dependencies-and-licenses.md`](../../apps/studio/docs/dependencies-and-licenses.md)、
[`docs/design/references/PROVENANCE.md`](../design/references/PROVENANCE.md) だけである。npm registry・各配布元との照合はnetwork禁止のため
未実施で、状態は「承認済み」にしない。

| 種別 | name | version | source | license | usage | redistribution concern | 確認者/日付 | 状態 |
|---|---|---|---|---|---|---|---|---|
| library（runtime） | react / react-dom | 19.3.1（exact） | npm | MIT（lockfile） | Studio renderer。Viteで `dist/renderer` に同梱 | 同梱物にMITの表示が残るかは未確認 | Kiro agent 2026-12-01 | LOCKFILE_ONLY |
| library（runtime・transitive） | scheduler | 0.28.0 | npm | MIT（lockfile） | react-dom と同梱 | 同上 | Kiro agent 2026-12-01 | LOCKFILE_ONLY |
| font | @fontsource/cinzel-decorative | 5.3.0（exact） | npm | OFL-1.1（lockfile） | Studioの見出し（latin 700・900） | OFL-1.1は再配布物にライセンス文と著作権表示を要する。repoには同梱しない（npmで取得） | Kiro agent 2026-12-01 | LOCKFILE_ONLY |
| font | @fontsource/cormorant-garamond | 5.3.0（exact） | npm | OFL-1.1（lockfile） | Studioの見出し（latin 500〜700） | 同上 | Kiro agent 2026-12-01 | LOCKFILE_ONLY |
| font | @fontsource/inter | 5.3.0（exact） | npm | OFL-1.1（lockfile） | Studioの本文（latin 400〜700） | 同上 | Kiro agent 2026-12-01 | LOCKFILE_ONLY |
| font | @fontsource/jetbrains-mono | 5.3.0（exact） | npm | OFL-1.1（lockfile） | Studioのコード表示（latin 400・600） | 同上 | Kiro agent 2026-12-01 | LOCKFILE_ONLY |
| framework（dev） | electron | 45.2.3（exact） | npm（バイナリはElectronの配布元） | MIT（lockfile） | Studioの実行環境。ソース起動時に取得 | Electron配布物は自身のLICENSEとChromiumのライセンス一覧を含む（未展開のため未確認） | Kiro agent 2026-12-01 | LOCKFILE_ONLY |
| library（dev） | electron-builder | 26.18.0 | npm | MIT（lockfile） | パッケージ化（NOT_RUN） | 配布しない | Kiro agent 2026-12-01 | LOCKFILE_ONLY |
| library（dev） | vite / @vitejs/plugin-react | 8.3.6 / 6.2.1 | npm | MIT（lockfile） | Studioのbuild | 配布しない | Kiro agent 2026-12-01 | LOCKFILE_ONLY |
| library（dev） | vitest / happy-dom | 5.1.0 / 21.0.4 | npm | MIT（lockfile） | Studioの単体試験 | 配布しない | Kiro agent 2026-12-01 | LOCKFILE_ONLY |
| library（dev） | @testing-library/dom / react / user-event | 10.4.2 / 16.3.3 / 14.6.8 | npm | MIT（lockfile） | Studioの単体試験 | 配布しない | Kiro agent 2026-12-01 | LOCKFILE_ONLY |
| library（dev） | axe-core | 4.14.0 | npm | MPL-2.0（lockfile） | アクセシビリティ試験 | 配布しない（MPL-2.0のファイル単位の義務は改変配布時のみ） | Kiro agent 2026-12-01 | LOCKFILE_ONLY |
| library（dev） | @playwright/test | 1.65.0 | npm | Apache-2.0（lockfile） | GUI E2E（人間が実行） | 配布しない | Kiro agent 2026-12-01 | LOCKFILE_ONLY |
| library（dev） | @types/react / @types/react-dom | 19.3.0 | npm | MIT（lockfile） | 型定義のみ | 配布しない | Kiro agent 2026-12-01 | LOCKFILE_ONLY |
| sample code（test fixture） | strip-final-newline | 3.0.0 → 4.0.0 | https://github.com/sindresorhus/strip-final-newline（HD-0025・HD-0026-a） | MIT（同梱の `before/license`・`after/license`、著作権者 Sindre Sorhus） | `packages/runner-controller` のCase Intake試験の固定ケース。製品コードではない | MITの表示は同梱済み。repoで再配布される唯一の第三者コード | Kiro agent 2026-12-01 | NOTICE_PRESENT |
| generated asset（image） | `docs/design/references/*.png` 7件と `apps/studio/src/renderer/assets/characters/*.png` 6件（同一バイトの複製） | — | ChatGPT（`gpt-image`）、C2PAのcreated 2026-11-07・11-09・12-01（PROVENANCE.md。署名は未検証） | 生成元の利用条件: NOT_PROVEN | 設計参照とStudioのキャラクター | 再配布権はMaintainerの確認待ち。`phantom-studio-approved.png` に「Kiroween 2026」の文字 | Kiro agent 2026-12-01 | NOT_PROVEN |
| name（event） | Kiroween 2026 | — | 提出先のイベント名 | 公式の名称・ロゴの利用条件: NOT_VERIFIED（network禁止） | Studio Settingsの「Made for Kiroween 2026」、README。Studioのロゴは製品名 `PHANTOM REPRO` | 公式ロゴの画像は含まない。参照合成画像の文字は上の行 | Kiro agent 2026-12-01 | NOT_VERIFIED |

既存の4行（canonicalize、typescript、@types/node、undici-types）と合わせて、直接依存22件すべてが台帳に載った。推移的依存を含む
383件の内訳（lockfile）: MIT 283、ISC 36、Apache-2.0 14、MPL-2.0 13、BSD-3-Clause 10、BlueOak-1.0.0 8、BSD-2-Clause 6、OFL-1.1 4、
Python-2.0 1、WTFPL 1、WTFPL OR ISC 1、(WTFPL OR MIT) 1、(MIT OR CC0-1.0) 1、0BSD 1。license欄がないのはworkspaceのlink 3件だけ。

配布物ごとのライセンス表示（NOTICE）の監査:
- 公開ソース（`git archive 0a502ec` の932ファイル）: `node_modules` と `dist` を含まない。repoで再配布する第三者のコードは
  strip-final-newlineの試験用コピーだけで、MITの表示を同梱している。プロジェクト自身はApache-2.0（`LICENSE`）。`NOTICE` ファイルはない。
- パッケージ版のStudio（NOT_RUN、配布しない）: react・react-dom・scheduler（MIT）、フォント4件（OFL-1.1）、canonicalize（Apache-2.0）を
  `dist` に同梱する。buildがライセンス表示を残すか、OFLの文を同梱するかはNOT_VERIFIED。パッケージ版を配布する前に、第三者ライセンス
  一覧の同梱を別の決定で行う必要がある。
- canonicalizeの配布物にNOTICEがあるかはNOT_VERIFIED（`node_modules` は `.kiroignore` で読み取り拒否）。

新規開発期間のEvidence（Git、全ref 308 commit、事実）: root commitは1件だけで `7cd387b`（2026-11-02T16:29:30+09:00、
2026-11-01 23:29 PST）。提出期間の開始（2026-10-30 09:00 PT）より前のcommitは、author日時・committer日時とも0件。root commitは
準備資料・Kiro設定・準備用スクリプトだけで、製品コードを含まない。製品の最初のcommit: verifier-core 2026-11-02（`b087c05`）、
runner-controller 11-05、synthetic-cli 11-07、Studio 11-07、candidate-generator 11-09。Git日時は自己申告の値で、第三者の記録
（GitHubのpush履歴）との照合は未実施（NOT_PROVEN）。Git初期化前の準備資料の作成日は、[development-provenance.md](development-provenance.md)
の記録どおり不明。

Kiro利用Evidenceの照合: [`docs/development/kiro-usage-evidence.md`](../development/kiro-usage-evidence.md) の記録は2026-11-02〜11-06
の項目で、最後の変更は `f442fc5`（2026-11-06）。冒頭の状態欄は「骨格のみ」のまま。2026-11-07以降（Studio、WP-1〜WP-5）のKiroの
利用は、commitメッセージ、`prep-policy.json` の承認記録、`tools/prep/check.mjs`、`.kiro/steering`・`.kiro/hooks`・`.kiro/skills`・
`.kiro/specs`、Studioの受入記録（`apps/studio/docs/gui-acceptance.md`）には残っているが、kiro-usage-evidence.mdには書かれていない。
この文書は本Amendmentの対象外で、変更していない。

## 5. Judging criteria mapping（Evidence plan）
採点や評価結果は書かない。残すEvidenceの計画のみ。公式の各基準は20%（10点）。

### Potential Impact
- 問いの要点: 実在の問題・実在の聴衆に対する説得力、実際に使えるか、直感性・アクセシビリティ。
- 残すEvidence: 想定利用者と課題の記述（出典つき）、2つの入口（不具合再現/変更比較）での実演、共有が任意であることの説明、アクセシビリティ検査記録（キーボード・フォーカス・Reduced Motion・文字拡大）。
- 注意: 実績や利用者数を主張しない。合成fixtureの結果を実測成功率に混ぜない。

### Technological Implementation
- 問いの要点: Kiroをどれだけ深く使ったか、AI開発の戦略、Kiro機能の多様な活用、実験。
- 残すEvidence: HACK-03の改善記録（Specs/Steering/Hooks/Skillsごとの目的・差分・失敗）、設計判断の履歴、テストとVerifierの設計、生成と判定の分離の実装根拠。
- 注意: 使った機能の数を競わない。Property-based testingやMCPは必要な場合のみ。使わないなら使わないと書く。

### Design
- 問いの要点: PoCではなく完成した一貫体験、直感的で洗練された意図的なデザイン。
- 残すEvidence: UIの状態一覧（空・生成中・不一致・共有不可・中断・再開）の実画面、デザイン方針（深紫・オレンジ・幻影、鏡を使わない）の適用記録、アクセシビリティ検査記録。
- Costume Contest（公式の趣旨: 洗練された印象的なUIで、spookyな要素がアプリの機能を高める）への適合: 幻影の演出が判定やEvidence表示という機能を助けていることを、画面単位で示す。装飾だけの演出は根拠にしない。
- 注意: モックと実装を区別する。偽の進捗・偽成功を表示しない。

### Innovation / Idea
- 問いの要点: 新規性、既存概念との違い、データセットなど公開資源の独自の組み合わせ。
- 残すEvidence: 既存手法との違いの記述（比較対象と出典）、「実行可能な幻影の分身」「生成・判定・共有承認の分離」の独自点の説明、公開資源の台帳。
- 注意: 新規性の主張は比較できる根拠がある範囲に限る。

### Presentation
- 問いの要点: end-to-endの動作が動画で明確か、問題・対象・重要性が伝わるか、分かりやすさ、記憶に残るか。
- 残すEvidence: 3分未満の台本とタイムコード、デモの実録、撮影環境の記録、素材の許諾記録、英語の説明文。
- 注意: 動画の内容は実際に動作する範囲のみ。

## 6. 停止条件
- 製品コード、Task A実装、Runner/Verifier/UI実装、依存追加、`git init`、コミット、リポジトリ作成、公開、AWS操作は人間の承認まで行わない。
- Gateを満たせない場合は実装・公開を止めて人間へ戻す。基準を緩めて通さない。
