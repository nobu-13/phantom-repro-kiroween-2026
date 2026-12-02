# 準備ファイルの責務

| 領域 | 役割 | 読み込み |
|---|---|---|
| `.kiro/steering/00-*`, `01-*` | 製品の核・停止条件・機密境界 | 常時。合計を短く保つ |
| `10-*`, `20-*`, `30-*` | Engine/Verifier、安全・共有、UIの規則 | 対象パスに一致したとき |
| `90-*` | セッション引き継ぎ | 手動 |
| `.kiro/skills/phantom-quality-workflow` | 再利用するレビュー手順 | 起動後、選んだモードだけ |
| `.kiro/specs/00-project-preparation` | 今回の準備の要件・設計・タスク | 当該作業時 |
| `docs/baseline` | v1.0とv1.1の凍結原本 | 必要な節だけ |
| `tools/prep` | ネットワーク不要の準備検査 | 明示実行または有効化後のHook |
| `docs/worklog/current.md` | 現在地と次の一手 | セッション開始・終了時 |

製品の将来ディレクトリは `packages/contracts`, `packages/verifier`, `packages/engine`,
`packages/runner`, `packages/snapshot`, `packages/packager`, `apps/studio` を推奨するが、今回は作らない。
パスを変更したらSteeringのfileMatchPatternも同じレビューで更新する。

## 選定しないもの
MCP・Powers・Custom Agentの新規導入はゼロ。接続数やAgent数は品質の代理指標にしない。
Agent Stopによる自動レビュー、保存ごとの全テスト、全設計書の自動埋め込みは行わない。
PreToolUseの汎用コマンド解析ガードも今回は作らない。文字列判定を安全境界と誤認させないため。
保存後Hookは不整合を通知する補助で、保存を取り消したり操作前に阻止するものではない。

## 版の扱い
Kiroの版は実機で確認。現行公式のHooks形式 `version:v1` / `hooks[]` / `trigger` / `action` を採用。
旧形式の `.kiro.hook`、`when/then` へ自動変換しない。非対応なら互換性確認で停止する。
準備スクリプトはNode 22以上の標準ライブラリのみ。依存なし。
製品のNode・React・テストライブラリはタスクAのSpecレビューで公式状況と実機を踏まえて固定する。
このキットのNode最低版を、最新の推奨版や製品の版固定と誤認しない。

## 開発段階へ移るとき
準備用policy/checkerは現在工程だけを検査する。次段階の承認時に、許可範囲・Spec・検査の役割をレビューして更新する。
失敗を消すためだけにcheckerを削除・常時成功化しない。製品の受入条件や安全境界は維持する。
