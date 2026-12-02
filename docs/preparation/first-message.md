PHANTOM REPROのKiro IDEプロジェクト準備を行ってください。
今回の許可範囲は準備の確認・合成データによる自己試験・結果記録だけです。
製品コード、Runner、Engine、Verifier、UI、AWSリソースは実装しないでください。

最初にSTART-HERE.md、prep-policy.json、.kiro/specs/00-project-preparation/、
docs/preparation/verification.mdを読み、製品の核・今回の範囲・停止条件を短く要約してください。
原本は必要な節だけ参照し、過去の未検証事項を実績にしないでください。

1. 実際のKiro IDE版、Sandbox状態、ignore適用、Workspace Trust、継承設定を確認してください。
   UIでしか確認できないものは人間の操作として残してください。
   ホームの設定全文、認証情報、環境変数全体を読み出したり出力したりしないでください。
2. 導入済みNodeが22以上かを確認してください。なければ自動インストールせず停止してください。
   次のコマンドは内容を確認し、必要な実行承認を受けて実行してください。
   node tools/prep/probe.mjs
   git --version
   node tools/prep/check.mjs
   node --test tools/prep/check.test.mjs
   node tools/prep/ci.mjs
3. Steering読込とSkill起動を、verification.mdの合成試験で確認してください。
   Skillはphantom-quality-workflowのevidence-auditを使い、P1欠測と古い承認を指摘してください。
4. Hookの有効化差分を提示して承認を受け、正常保存・異常保存・復旧・作成を確認してください。
   Hookの存在やchecker単体の成功だけで、発火済みと報告しないでください。
5. MCPを新規追加せず、空のmcp.jsonだけで継承接続が消えたと判断しないでください。
   安全設定への書き込みが拒否された場合は迂回せず、ユーザーの手動操作へ戻してください。
6. 準備結果をテンプレートからdocs/preparation/local-readiness.mdへまとめてください。
   共有前に機密・絶対パスを除いてください。未確認はNOT_RUNまたはBLOCKEDのままにしてください。

新規依存導入、MCP/Powers追加、allow-all、Sandbox無効化、実機密の使用、
実アプリの実行、GitHub公開、push、AWS操作、製品実装は禁止です。
既存設定を一括上書きしないでください。準備成功は製品実装の承認ではありません。

最後に、変更ファイル・実行結果・PREP-01〜10・ブロッカー・必要な手動操作を報告し、
タスク群AのFeature Specや製品コードへ進まず、必ず停止してください。
