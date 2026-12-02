# CIへの接続方針
現時点で実装した入口:
```sh
node tools/prep/ci.mjs
```
checker→自己試験の順で実行し、失敗時は非ゼロ終了する。外部依存インストールは不要。成功時の表示 `PREP_CI_ENTRY_OK; scope=prep_checks_only` は、この入口が実行した範囲（準備の検査だけ）を表す。遠隔CIで動いたか、製品の試験を実行したかは表さない。
GitHub Actions（`.github/workflows/verify.yml`）を追加した。Required check設定はまだ作成していない。
遠隔CIはclean checkoutのtracked repository stateだけを検証する。gitignoreの内部worklog（`docs/worklog/current.md`）はrepositoryの完全性の検査の対象外で、CIで生成しない。
遠隔CIを接続するときは、実機で決めたNodeの具体版、Actionの固定参照、最小権限を別途レビューする。
この検査の成功で製品のlint/typecheck/unit/E2E/security testsを実行済みとしない。
未実装の検査を空の成功コマンドで埋めない。タスクAのSpecで本物の検査入口を追加する。
