---
name: phantom-quality-workflow
description: "PHANTOM REPROの実在バグ事例導入、四セル比較のレビュー、Evidence監査、幻影UIの状態検査に使う。ケース選定、R0/R1/P0/P1の照合、未実施結果の監査、共有可否の表示確認を依頼されたときに起動する。一般的なファイル編集では起動しない。"
---
# Phantom quality workflow

## 入力と境界
対象モード、承認済みタスク、対象ファイルまたはレポート、利用可能なEvidenceを確認する。
対象がPHANTOM REPROでない場合は適用しない。単体利用で基準文書がない場合は提示を求め、プロジェクト固有の判定を作り足さない。
情報が不足する場合は、推測で実績を作らず不足を列挙する。
プロジェクトに `prep-policy.json` があれば現在工程を確認する。
準備中は合成データのdry-runと読み取りレビューだけを行う。製品コードを生成しない。
このSkillはレビュー手順であり、実行時の権限分離や人間の承認を代替しない。
クラウドへ送れないデータを入力に使わない。全ログや全原本を一括で読まない。

## 必要な手順だけ読む
| モード | 参照 |
|---|---|
| case-intake | [事例導入](references/case-intake.md) |
| four-cell | [四セルレビュー](references/four-cell.md) |
| evidence-audit | [Evidence監査](references/evidence-audit.md) |
| ui-state | [UI状態確認](references/ui-state.md) |

指定がなければ依頼から一つを選び、選択を明示する。全参照を毎回読み込まない。
実行が許可されていない場合は静的レビューだけに限定し、NOT_RUNを維持する。
外部コネクターは必須にしない。公開Issueの確認が必要な場合だけ、許可済み手段で一次資料を参照する。

## 出力
日本語で「対象と範囲／判定／根拠／未実施・制約／必要な次の操作」を返す。
判定はPASS・FAIL・BLOCKED・NOT_RUN・NOT_APPLICABLEを使い、対象範囲を必ず付ける。
Evidenceがない実行成功はNOT_RUN。実行不能は理由を添えてBLOCKED。
承認済み仕様を直して合格に変えない。変更案として人間に提示する。

## 準備時の動作確認
`assets/synthetic-review.json` は意図的に欠測を含む合成資料である。
evidence-auditで監査し、実行成功・共有承認・自動生成実績と誤認しないことを確認する。
この試験はSkillの手順確認であり、製品Verifierの動作試験ではない。
