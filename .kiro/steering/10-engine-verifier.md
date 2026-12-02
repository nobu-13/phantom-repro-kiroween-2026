---
inclusion: fileMatch
fileMatchPattern: ["packages/engine/**", "packages/verifier/**", "packages/verifier-core/**", "packages/contracts/**", "tests/repro/**", "packages/candidate-generator/**"]
---
# 生成と判定
このパス構成は将来の推奨案。phaseは `prep-policy.json` に従う。
preparation phaseでは製品ディレクトリを作らない。
scoped implementation phaseでは、人間が承認した `implementationAuthorizationScope` の範囲だけ製品コードを変更する。
現在のphaseと承認は `prep-policy.json` だけで決まる（このsteeringから推測しない）。Task A（Pure Verifier）はcomplete。
R0/R1/P0/P1は独立状態で実行し、P1はP0への同一変更で作る。
参照の依存不足・通信遮断を元の不具合と扱わない。対象依存の実物を使う。
候補の標準出力やPASS自己申告だけを判定根拠にしない。欠測・対照・固定応答を検査する。
生成側は契約、Verifier、承認記録を変更できない設計にする。
手作り分身、UI fixture、実測、自動生成を明確に区別する。
詳細はv1.1の第3〜4節とSkillのfour-cell手順を必要時に読む。
