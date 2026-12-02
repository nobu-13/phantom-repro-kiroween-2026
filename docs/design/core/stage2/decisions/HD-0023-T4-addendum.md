Decision-Id: HD-0023-T4-addendum
Decision-Status: APPROVED — T4-LIMITED ADDITIONAL AUTHORIZATION (option B, revised)
Decided-By: human (no-isa)
Parent-Decision: HD-0023 (unchanged by this record); HD-0023-T3-addendum (unchanged by this record)
Baseline-Commit: 3cfb6abd32f368fad2665631a5a58c4552744bdd
Scope: MVP_NODE_LOCAL_FOUR_CELL_CODE_ONLY
Execution-Authorized: NO
Signature: NONE
Recorded-By: Kiro, from the human's explicit written instructions in the working session ("Phantom Repro — T4 Studio Full Autonomous Development", section 1, and "Phantom Repro — T4限定追補・Studio統合再開", sections 1–4). This record is committed alone, before any T4 product code change.

# HD-0023 T4 限定追補

## 1. 位置付け

- HD-0023 の T4（Studio）に限定した追加 Human Authorization。no-isa の本指示による明示承認であり、Kiro が作成・推定・代行した承認ではない。
- 目的：実際の Electron Studio（Main Process）から T3 の Case Flow（`packages/synthetic-cli/src/case-flow.ts`）を、実行権限を伴わない製品 API として呼び出し、Generate / Compare / Four-Cell Plan を表示すること。
- HD-0023 本文、T3 限定追補、`prep-policy.json`、Steering、Verifier の判定条件、安全 Gate、実行フラグ、署名、実行禁止は変更しない。CandidateやVMの実行権限は与えない。

## 2. 追加承認された変更範囲

| パス | 範囲 |
|---|---|
| `packages/synthetic-cli/src/case-flow.ts` とその関連テスト | 実行環境依存の分離：モジュール初期化時に `import.meta.url` を評価しない。明示されたリポジトリルートを基準に、同じ固定3種類のデータ（同梱ケース、Static Policy、Generator ソース）を読む `readCaseFlowSourcesFrom(repositoryRoot, caseId)` 等。既存の `runCaseFlow(sources, stage, reread)` と読み取り処理を再利用し、重複実装しない。CLI の既存挙動を維持 |
| `packages/candidate-generator/src/fixture-io.ts` とその関連テスト | CommonJS バンドル時の初期化問題（`FIXTURES_ROOT`）の修正に限る。Fixture I/O の安全性と CLI 互換性を維持 |
| `apps/studio/src/**`、`apps/studio/test/**` | Main の専用 Adapter、専用 IPC、Main / Preload / Shared / Renderer の型・実装・試験 |
| `apps/studio/test/static/boundary.test.ts` | 専用 Adapter のみに必要な import を許可する限定変更と、未許可 import の負例試験 |
| `docs/design/core/stage2/decisions/HD-0023-T4-addendum.md` | 本記録 |

## 3. 条件

- Renderer から任意の Path・URL・コマンドを受け取らない。固定された同梱ケースのみ。
- Symlink、Traversal、サイズ超過を拒否。Static Policy の SHA-256 検証と Generator Code Digest の再計算を維持。
- 基準パスは Main Process で `app.getAppPath()` から求め、固定のリポジトリ構造を検証し、期待するファイルが無ければ fail-closed。
- Renderer には Case Flow の表示用 Summary だけを返す。生のソースコード、秘密情報、任意の File Path は返さない。
- 既存の IPC 送信元検証、Electron Sandbox、CSP、Network 遮断を維持する。
- 静的検査をパス文字列の分割などで迂回しない。試験の無効化、期待値の恣意的変更をしない。
- パッケージング設定は変更しない。パッケージに必要なリソースが含まれない場合、Generate は理由付きで利用不可とし、パッケージ版を動作確認済みと報告しない。

## 4. 追加承認されたコマンド

- `node apps/studio/scripts/build.mjs`（静的ビルドのみ）。Electron、Candidate、参照コード、VM、Guest の実行は承認しない。ビルド成功を Electron 起動成功の証明としない。Electron 起動と実 GUI 受入は人間が実施する。

## 5. Commit の分離

この追補記録を1つの Commit とし、T4 の製品コード・試験の変更は別の1つの Commit とする。Git push はしない。

S6=NOT_REVIEWED、Gate 1=PENDING_HUMAN_VERIFICATION、Gate 2=NOT_COMPLETED、Gate 3=NO-GO（変更しない）。
