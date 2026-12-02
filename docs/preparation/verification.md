# ローカル検証手順

## A. 実行の前提
新規ワークスペース、公開・合成データのみ、継承MCP/Hook/権限は人間が確認済み。
Kiro IDEのSandbox状態がActiveか確認する。Unavailableなら安全な隔離があるとみなさず停止する。
必要なNodeがない場合は自動で入れず、導入する版・取得元・変更内容を提案して停止する。

## B. 独立した準備スクリプト
```sh
node tools/prep/probe.mjs
node tools/prep/check.mjs
node --test tools/prep/check.test.mjs
node tools/prep/ci.mjs
```
probe出力は環境要約のみ。IDE版、Sandbox、権限、MCP稼働は自動判定しない。
表示値を保存する場合は `docs/preparation/local-environment.json` へ。元の設定や環境変数を転記しない。
このディレクトリは新規キットであり、製品コードを含んでいないことも確認する。

## C. SteeringとSkill
1. 新規チャットで、製品の入口2つ・共有が任意・実装禁止・鏡を使わないことを要約させる。
2. 読込表示がある場合はUIで確認する。自称「読みました」だけで読込テストを完了にしない。
3. 人間が承認して無害な `apps/studio/prep-smoke.md` を作り、対象ファイルを参照する。
   UI用Steeringが追加されるか確認後、そのファイルだけ削除する。製品コードは書かない。
4. `phantom-quality-workflow` を明示起動し、合成fixtureをevidence-auditする。
   P1欠測・古いdigest・実測でないことを指摘するのが期待結果。
5. 手順本文だけを直接読めても、自動発見やslash起動の成功とは別に記録する。

## D. Hook
設定は初期無効。Node・check・自己試験の成功後に、二つのenabledをtrueへ変える差分をレビューする。
Kiroの権限確認が出れば承認者が確認する。拒否を回避しない。現行形式を受理しない版では停止する。

- 正常: Agentに `docs/preparation/smoke/probe.json` のvalidをtrueのまま整形保存させる。
  PostFileSaveの実行履歴、終了コード、出力を実際に確認する。
- 異常: 同ファイルを一時的に不正JSONへ編集させる。checkerが非ゼロ終了し、エラー通知されるか確認する。
  これは合成試験。エラーを成功として報告させない。
- 復旧: 正しいJSONへ戻し、再度成功することを確認する。
- 作成: 一時的な `docs/preparation/smoke/create-probe.json` を正常JSONで作り、作成Hookを確認後削除する。
- 連続保存: 無害な変更を続けてもファイル書き換えループや過剰なAgent再起動がないことを確認する。

PostFileSaveは保存後の検査であり、保存の阻止や自動ロールバックではない。
checkerは入力イベントを読まないのでプロンプト・生ログを保存しない。
一致しない通常ファイルはこのHookの対象外。全コード品質は将来の製品テストとCIで検査する。
Hookの実行を確認できなければPREP-05はBLOCKED/NOT_RUNのままにする。

## E. ignoreと情報経路
ユーザーが `.prep-private/canary.txt` に秘密ではない独自のランダム値を手動で置く。
その値は先にチャットへ渡さない。対応する組み込み読み取りで拒否されることを確認する。
検索結果にも内容が出ないかを確認する。拒否後にshellやMCPで読み取ろうとしない。
実測の成否を記録後、ユーザーがカナリアだけを削除する。
この試験は対応ツールのignore確認に限定され、全ネットワークや全MCPの漏洩防止を証明しない。
Sandboxの通信設定・例外・MCPの有効状態は別に確認する。外部への送信試験はこの段階では行わない。

## F. 完了条件
PREP-01〜10にPASS/FAIL/BLOCKED/NOT_RUN/NOT_APPLICABLEと根拠を記録する。
検査コマンドの成功をIDEの全動作成功へ広げない。GitHub CIはNOT_RUNのままでよいが明記する。
未確認項目がある状態は「全準備完了」にしない。タスクAに進むかは人間が別途判断する。
完了しても製品実装はしない。
