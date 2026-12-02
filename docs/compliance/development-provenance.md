# Development Provenance（事実の記録）
状態: 記録開始。製品コードは未着手。ここには確認できた事実と、確認できていない点だけを書く。

## 基本情報
- Project name: PHANTOM REPRO
- Hackathon: Kiroween 2026（https://kiroween.devpost.com/rules）
- Submission Period: 2026-10-30 09:00 PT 〜 2026-12-04 14:00 PT
- Product code status: NOT_STARTED
- Product implementation start date: 未確定。Task A開始時に、Git履歴（最初の製品コミット）で確定する。
- Reused product implementation: none
- Third-party dependencies: none selected yet
- License: Apache-2.0（人間決定。`LICENSE` を配置済み）
- productImplementationAuthorized: false

## 人間決定（レビュー済み）
- 準備資料とproduct implementationを明確に分離する。
- 準備資料の日付を、product implementationの開始日として扱わない。
- product implementationの開始日はTask A開始時にGit履歴で確定する。
- 不明な過去日時を推測して記載しない。

## Pre-product baseline（Git記録）
- Baseline commit SHA: `7cd387bf107683e4ccf5c62eae4b7a7b525af12c`
- Git commit timestamp: 2026-11-02T16:29:30+09:00（これは「Git commitが作成された時刻」であり、準備資料そのものの作成時刻ではない）
- Baseline commit message: `chore: establish Kiroween 2026 pre-product baseline`
- Baseline purpose: boundary between preparation and product implementation
- Product implementation at baseline: NOT_STARTED
- Reused product implementation: none
- Baseline tag: `kiroween-pre-product-baseline`（本記録を含むprovenance commitを指す。上記baseline commitではない）
- 準備資料の original creation date は、このGit履歴から証明できるとは主張しない。

## Pre-product baseline の考え方
- Git初期化以前に存在した準備資料は、pre-implementation preparation artifacts として扱う。製品実装ではない。
- これらの original creation date は、Git履歴から証明できるとは主張しない。不明な作成日は推測しない。
- baseline commit は「準備フェーズと製品実装開始の境界」を作るためのもの。baseline確立時点で Product implementation は NOT_STARTED。
- product implementation は、pre-product baseline より後に開始する。
- Existing product implementation reused: none。

## 作成物の区分
| 区分 | 内容 | 状態 |
|---|---|---|
| 準備資料（コンセプト・要件・設計） | `docs/baseline/`（v1.0とv1.1）、`.kiro/specs/00-project-preparation/` | 製品コードではない |
| 準備用の構成 | `.kiro/steering/`, `.kiro/skills/phantom-quality-workflow/`, `.kiro/hooks/`, `.kiro/settings/`, `.vscode/`, `.kiroignore`, `.gitignore`, `prep-policy.json` | 製品コードではない |
| 準備用の検査スクリプト | `tools/prep/*.mjs` | 準備構成を検査するスクリプト。製品コードではない。製品として提出するかは未決定 |
| 準備の記録 | `docs/preparation/`, `docs/compliance/` | 記録資料。`local-readiness.md` は非公開 |
| 製品コード（Runner / Engine / Verifier / UI） | なし | NOT_STARTED |

## 確認できる記録（事実のみ）
- ワークスペース内のファイルの更新日時は、最も古いもので 2026-11-01。これはZIP展開や編集の日時である可能性があり、作成日の証明ではない。この日付を準備資料の作成日、または製品実装の開始日として扱わない。
- Kiroでのこのワークスペースでの準備確認: 2026-11-02。
- Gitは未初期化のため、コミット履歴による記録はまだない。
- 準備資料と準備用スクリプトの作成日・作成者・使用ツールを示す一次記録は、このワークスペースには無い。推測で補わない。

## 開示（Official Rulesの「pre-existing code or work」の観点）
- 準備資料（コンセプト・要件・設計）と準備用の構成・スクリプトは、製品実装の開始前に用意されたもので、製品の実装コードではない。公開リポジトリにはこれらの区分と、製品実装との違いを明記する。
- 既存プロジェクトの製品コードは流用しない。
- 作成日・作成者・使用ツールが不明な点は「不明」と書く。提出時の開示文面は人間が確定する。

## 依存と自作成果物の区別
- 依存（OSS・framework・library）: 現時点でなし。導入時は `kiroween-2026-compliance.md` §4 の台帳に記録する。
- 自作成果物: 製品コード（未着手）。
- 準備用スクリプトはNode標準ライブラリのみを使用している。
- 追記（2026-11-02）: 人間がTask A Core-1の実装を限定承認した（scope `TASK_A_CORE_1_ONLY`、根拠はDesign Closure commit `41405774d6fc72c9c4d9acc3eae2083aace80863`）。製品コード（`packages/verifier-core/`）の作成を開始した。commitは人間レビュー後で、最初の製品コミットIDは未定。依存3件（canonicalize 5.1.0、typescript 5.9.3、@types/node 26.6.6）を `package.json` に宣言したが、installはnetwork遮断でBLOCKED（台帳は `kiroween-2026-compliance.md` §4）。
- 追記（2026-11-02）: 人間のCore-1 Implementation Reviewの後、人間がregistryへのnetwork accessを許可し、依存3件と推移的依存1件（undici-types 8.9.0）を `package-lock.json` で固定して導入した。`prep-policy.json` のphaseを `task-a-core-1` にした（scopeは `TASK_A_CORE_1_ONLY` のまま）。commitは人間の再レビュー後。
- 追記（2026-11-02）: Core-1はcommit `b087c055f15c10752cbb22ae52ffd11aa61d6f02`（`feat: implement Task A verifier core foundations`）で記録した。人間がCore-2 Stage 1（S0〜S7 Gate Layer）だけを承認し、`prep-policy.json` をphase `task-a-core-2-gates`、scope `TASK_A_CORE_2_GATES_ONLY` にした。Gate Layerの実装は人間レビュー前で、commitしていない。新しい依存は追加していない。
- 追記（2026-11-02）: Gate Layerの人間レビュー（CONDITIONAL_PASS）の修正を反映し、commit `feat: add Task A verifier gate layer` で記録した。Verifierの版を0.1.0にした（package版とlockfileも同じ）。新しい依存は追加していない。A1〜A4、overall verdict、VerificationReportの生成はNOT_AUTHORIZEDのまま。
- 追記（2026-11-02）: Gate Layerはcommit `68186fe66ca39842ca357c9f23f71d381b164a1d` で人間レビュー済み（PASS）。人間がCore-2 Stage 2（A1・A2のcorrespondenceだけ）を承認し、`prep-policy.json` をphase `task-a-core-2-correspondence`、scope `TASK_A_CORE_2_A1_A2_ONLY` にした。Verifierの版を0.2.0にした（package版とlockfileも同じ）。新しい依存は追加していない。A3、A4、overall verdict、VerificationReportの生成はNOT_AUTHORIZEDのまま。
- 追記（2026-11-02）: A1・A2はcommit `280272c28c63b4411462eb88680afaa9586f8b87` で人間レビュー済み（CONDITIONAL_PASS）。人間がENUMの修正（HD-S3-01）とA3・A4を承認し、`prep-policy.json` をphase `task-a-core-2-delta-control`、scope `TASK_A_CORE_2_A3_A4_ONLY` にした。Verifierの版を0.3.0にした（package版とlockfileも同じ）。新しい依存は追加していない。overall verdictとVerificationReportの生成はNOT_AUTHORIZEDのまま。
- 追記（2026-11-02）: A3・A4はcommit `ac2e21fec807d9b866bdbd7bf96d4ac1b6e9fa53` で記録した。人間がTask A Finalization（gate→軸の伝播、overall verdict、VerificationReportの純粋な生成、ApprovalRecord.checkVersion、偽候補F1〜F20、TA-ACC-01〜45の最終評価）を承認し、`prep-policy.json` をphase `task-a-finalization`、scope `TASK_A_FINALIZATION_ONLY` にした。Verifierの版を0.4.0、ACTIVE_VERIFIER_POLICYのpolicyVersionを'2'にした（package版とlockfileも同じ）。新しい依存は追加していない。受入評価でTA-ACC-07がFAIL（OQ-F-01）のため、commitしていない。Runner: NOT_IMPLEMENTED、Measured PASS: DISABLED、Real E2E: NOT_RUN、Public Summaryの生成: なし。
- 追記（2026-11-02）: Task A Finalizationの人間レビュー（CONDITIONAL_PASS）で、OQ-F-01は選択肢(a)（メッセージだけの契約の拒否を全モードに適用）に決まり、TA-ACC-27の数値の方針が承認された。Verifierの版は0.4.0のまま、policyVersion '2' のまま。tasks 4.4のbaselineとの追跡を作成した。新しい依存は追加していない。承認範囲 `TASK_A_FINALIZATION_ONLY` はcommit後も維持する。
- 追記（2026-11-02）: Task A Pure Verifierはcommit `03ec439c041afd8550b0e35d4e8212e5e64471ae`（`feat: complete Task A pure verifier`）で記録し、人間の最終レビューでPASS（COMPLETE）となった。実装の承認を閉じ、`prep-policy.json` をphase `task-a-complete`、`productImplementationAuthorized=false`（scopeの各fieldは削除）にした。Task Bは未承認。Runner・Generator・Isolation Runtime・UI・Public Summaryの生成は未実装、Measured Verificationは無効、Real E2Eは未実施。
- 追記（2026-11-02）: 人間がTask B Design Closure（設計だけ）を開始し、`prep-policy.json` をphase `task-b-design`、`productImplementationAuthorized=false`（scopeの各fieldなし）にした。Task BのSpec（`.kiro/specs/02-isolated-runner-evidence/`）を作成した。Runnerの製品コードは作っていない。依存・VM基盤のinstall、Linux imageの取得はしていない。
- 追記（2026-11-02）: Task B Designは人間の最終レビュー（DESIGN_REVIEW = PASS_PENDING_DOCUMENT_UPDATE）の反映でDESIGN_APPROVEDになり、commit `docs: approve Task B isolated runner design` で記録した。Task Bの製品の実装は未承認、Measured Verificationは無効、最終の隔離backendは未承認。依存・VM基盤のinstallはしていない。
- 追記（2026-11-03）: GitHub上のrepository（`nobu-13/phantom-repro`、reviewed HEAD `609094e`）の外部レビュー（external human / ChatGPT GitHub review）でTask A Verifierのintegrityの不足が見つかった。人間が限定の実装（scope `TASK_A_INTEGRITY_AMENDMENT_ONLY`）を承認し、branch `fix/task-a-0.5-integrity` でverifierVersion 0.5.0の追補（TA-ACC-46〜48）とGitHub Actionsの検査を加え、承認を閉じた（phase `task-b-design`、`productImplementationAuthorized=false`）。新しい依存は追加していない。
- 追記（2026-11-03）: Task A 0.5.0 Integrity AmendmentはExternal GitHub Review（reviewed commit `632ea35`、GitHub Actions SUCCESS）でAPPROVEDになり、mainに入った。人間がTask B B1（scope `TASK_B_B1_ISOLATION_PROOF_ONLY`）を承認し、branch `feat/task-b-b1-isolation-proof` で `prep-policy.json` をphase `task-b-b1-isolation` にした。Limaの取得はKiroの実行環境のnetworkの制限で失敗し、installはしていない。Measured Verificationは無効のまま。
- 追記（2026-11-03）: B1の実行方式を人間がHost-Executed Probeに決めた（Sandboxのnetwork方針は変えない）。B1の承認の範囲で、利用者が実行するprobe harness（`tools/b1/`）とEvidenceの説明（`docs/evidence/b1/README.md`）を加えた。Kiroはnetwork・Lima・VMを使っていない。新しい依存は追加していない。
- 追記（2026-11-26）: 2026-11-03より後の経過は、この文書ではなくGit履歴（多くのcommitメッセージにscopeとHuman Decisionを記録）と、`prep-policy.json`・`tools/prep/check.mjs` の承認記録（現行と廃止済みの各authorization、凍結fixture）を正とする。冒頭の「製品コードは未着手」（状態欄と表）は記録開始時点（2026-11-02）の状態である。現在は製品コード（`packages/verifier-core`、`packages/runner-controller`、`packages/synthetic-cli`、`packages/candidate-generator`、`apps/studio`）がある。2026-11-03より後に加えた依存（Phantom StudioのReact、Electronなど）は `apps/studio/docs/dependencies-and-licenses.md` に記録している。Product Completion WP-1（Evidence表示の正確化）はcommit `a3384e220cb33ce88f7fd3d0f76e8925d66686b5` で記録した。人間がWP-2（文書の整合、scope `PRODUCT_COMPLETION_WP2_DOCUMENTATION_ALIGNMENT_CODE_ONLY`、Human Decision `WP2-DOCUMENTATION-ALIGNMENT-20261126`）を承認した。Measured Verificationは無効、実行許可の定数（`LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED`、`LOCAL_RUN_ROOT_REAL_START_AUTHORIZED`）は2つともfalse、Real E2Eは未実施。
- 追記（2026-11-27）: WP-2はcommit `4af1a9b6f2095acb65268b0d2db848cb4e1a0c21` で記録した（Commit Approval `WP2-LOCAL-COMMIT-20261127`）。人間がWP-3（安全なデモ経路の文書化、scope `PRODUCT_COMPLETION_WP3_SAFE_DEMO_PATH_CODE_ONLY`、Human Decision `WP3-SAFE-DEMO-PATH-CODE-ONLY-20261127`）を承認した。`docs/safe-demo-path.md` は合成Fixtureだけを使うデモ手順で、コードとテストからの静的照合に基づき、実演は未実施（NOT_RUN）。製品コード・テストハーネス・GUIは変更していない。実行許可の定数は2つともfalse、Real E2E・実Trialは未実施。
- 追記（2026-11-27）: WP-3はcommit `ea78b242f85ce2106922a0e2e3030c04eeb3323e` で記録した。人間がWP-4（GUI E2Eとデモの検証、scope `PRODUCT_COMPLETION_WP4_GUI_E2E_DEMO_VALIDATION`、Human Decision `WP4-GUI-E2E-VALIDATION-20261127`、限定ループバック例外 `WP4-LOOPBACK-EXCEPTION-20261127`）を承認した。Phase Aではデモ手順（zsh対応、再ビルドと鮮度確認）とGUI受入runbookを整え、Policyを移行した。GUI E2E・Studioビルド・デモは人間だけが実行し、Phase A時点ではすべて未実施（NOT_RUN）。例外は手続き上の記録であり、OSレベルの通信遮断ではない。実行許可の定数は2つともfalse。
- 追記（WP-5 Phase 0A。Human Decisionに日付・識別子の記載がないため記録しない）: WP-4はcommit `1ce865abcaec8bfbc9465c2ee9ecc41f30f14fcb` で記録した。人間がWP-5（Phantom StudioのUI改善、scope `PRODUCT_REFINEMENT_WP5_STUDIO_UI_CODE_ONLY`、Human Decision「WP-5 Phase 0A — Authorization Migration」）のPolicy移行を承認した。WP-4のPolicyは同一バイトの凍結fixtureとして残した。denied 148件は同じ順で維持し、追加はない。例外は4件で、すべてパスを限定する（ui・apps_studio_changeは列挙したRenderer・表示対応・画像コピー・build検査・テスト・Studio文書だけ、child_process_spawnは人間が実行するWP-4の入口コマンドと子プロセスを起動しないエージェントのコマンドだけ、network_accessはWP-4と同じループバック観測だけ）。Phase 0Aで変更したのはPolicy移行の6ファイルだけで、製品コード・画像・PROVENANCE.md・Evidenceは変更していない。commit・pushは行っていない。UI実装、画像の来歴登録、ビルド、GUI E2Eは未実施（NOT_RUN）。実行許可の定数は2つともfalse。
- 追記（WP-5 Phase 0B・0C。Human Decisionに日付・識別子の記載がないため記録しない）: Phase 0Bで、新しいキャラクター画像3枚（NOT RUN、UNVERIFIED、REJECTED）の来歴を `docs/design/references/PROVENANCE.md` に追記し（既存の記録は変更していない）、3枚を個別のパス指定でstageした（commitはしていない）。Phase 0Cで、人間の判断HD-C1・HD-C2に基づき、WP-5 Policyの許可ファイルに `apps/studio/test/main/e2e-workspace.test.ts` と `apps/studio/test/static/boundary.test.ts` を加えた（44件から46件）。変更してよいのは画面の構成に依存するアサーション（メニュー数、画面名と見出し、初期画面、Evidence詳細の表示場所、スクロール）だけで、Workspaceの隔離、ユーザーデータ、起動条件、通信、PASS画像の表示条件、Rendererの判定禁止、その他のセキュリティ検査は維持する。Allowed 9件、Denied 148件、Exceptions 4件の種類と文面、承認記録は変えていない。
- 追記（WP-5 Phase 1 修正。Human Decisionに日付・識別子の記載がないため記録しない）: 人間がPhase 1の単体テスト（vitest、23ファイル・445件PASS）を実行して合格とした。そのうえで、WP-5 Policyの許可ファイルに `apps/studio/src/renderer/components/ErrorBoundary.tsx` を加えた（46件から47件）。変更はボタンの文言（Back to Home → Back to Prepare）だけで、エラーの捕捉、戻る処理、送信しない動作は変えない。Allowed 9件、Denied 148件、Exceptions 4件の種類と文面、承認記録は変えていない。BuildとGUI E2Eは未実施（NOT_RUN）。
- 追記（2026-12-01、WP5-CLOSURE-AMENDMENT-20261201）: 人間がWP-5 Closure Amendmentを承認した（Human Decision。識別子は既存の `WPn-名称-YYYYMMDD` の採番に従いKiroが付け、重複がないことを確認した。日付は作業セッションで受け取った日）。承認範囲は、(A) `ReferencePanel.tsx` をWP-5の許可ファイルに加え（47件から48件）、`bundle_read_failed` を既存の `isInternalReadFailure()` でERROR（"Bundle could not be read"）として表示し、正しいREJECTED表示を維持する修正と、`studio.test.tsx` の回帰テスト1件（ERRORとREJECTEDの両方を検査）、(B) ルート `README.md` の更新（4画面、最新の検証結果、Judge Quick Start、Generateの範囲、Synthetic／Measuredの区別、macOSのソース起動。未検証の手順はNOT_PROVEN）、(C) `docs/design/core/stage2/` の7文書で個人のホームディレクトリのパスを `~`（代入文では `$HOME`）に置き換えること（HD-0023とHD-0025には編集の注記を付け、判断内容・日時・署名・技術的な結論は変えない。Git履歴は書き換えない）、(D) これに必要な最小のPolicy修正である。Policyは、許可項目 `wp5_closure_documentation` を加えて10件とし、`ui` と `apps_studio_change` の例外のpathsにReferencePanelを加え（48件、54件）、basisに `closureAmendmentApprovalRecord` を加えた。Denied 148件、例外の種類と文面、WP-4のfrozen fixture、保護対象、実行定数、Gate3、Production Binding、Measuredは変えていない。Vitest、Build、GUI E2Eは人間の実行で、この時点では未実施（NOT_RUN）。commitとpushは承認されていない。
- 追記（2026-12-01、WP5-RELEASE-COMPLIANCE-AMENDMENT-20261201）: 人間がWP-5をCLOSEDとし、Release Baselineを `0a502ec3962ea6a7ce3f2adb4a05cbd3af064a1d` に固定した。WP-5の4グループは、人間の承認（WP-5 Release Baseline Human Decision）のもとで、個別のパス指定によりcommitした: `5b49ab0`（Policy migration）、`234f791`（参照画像とProvenance）、`bdd4608`（Studioの実装とテスト）、`0a502ec`（ドキュメント）。pushはしていない。続けて人間が、Kiroween 2026の提出準備に限った変更（compliance台帳の追記、この記録の補足、`docs/release/` のDevpost提出文案と英語のデモ台本、そのためのPolicy・allowlist・静的試験の最小の更新）を承認した。phase・scopeは変えず、allowed項目 `wp5_release_compliance_documentation` とbasisの記録を加えた。応募資格に関するGitの事実（root commit `7cd387b` が2026-11-02T16:29:30+09:00、提出期間の開始より前のcommitは0件、製品コードの最初のcommitは `b087c05`）と未証明の点は `kiroween-2026-compliance.md` §4の同日の追記に記録した。公開用Repositoryは新しく作る方針（既存のprivate repositoryは保持、Git履歴は変更しない、開発の時系列とKiro利用のEvidenceを残す）だが、作成・pushは承認されていない。Runner・VM・Measured・Gate 3・Production Bindingは無効のまま。

## 更新ルール
- 事実のみを追記する。過去の記録を書き換えず、訂正は日付つきで追記する。
- Task A開始時に、開始承認の日時と最初の製品コミットIDを追記する。
