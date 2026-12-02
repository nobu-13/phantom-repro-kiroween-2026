---
inclusion: fileMatch
fileMatchPattern: ["packages/runner/**", "packages/snapshot/**", "packages/packager/**", "tests/security/**", "packages/runner-controller/**"]
---
# 実行と共有
原環境へ書き込まない。本番認証情報、SSH agent、管理ソケットを継承しない。
実コードを動かす前に隔離・資源制限・取消・回収を実証する。KiroのSandboxは製品Runnerではない。
参照と分身の領域を分ける。分身から元コード・Verifier・承認へ到達させない。
公開物は新規領域に許可されたファイルだけ集める。元ディレクトリの丸ごと圧縮をしない。
内容・契約・検査版が変われば公開承認は失効。秘密のハッシュや対応表も安易に公開しない。
ローカル検証と共有可否は別。未承認のローカル分身を自動公開しない。
詳細はv1.0第7節とv1.1 ADR-03/04を必要時に読む。
