# Stage 2B WP6-1d-A Human の承認の証拠の訂正の追補

| 項目 | 値 |
|---|---|
| 対象の報告 | `docs/design/core/stage2/stage2b-wp6-1d-a-writer-constructor.md`（commit `00c21cd`）。本文は変えずに残す |
| 対象の実装 | commit `2793cc0`（`vm-config-writer.ts`、`stage2b-constructor-closure.test.ts`）。変えない |
| review を受けた HEAD | `00c21cd4ffa704b003e9d5b7c703d752e84151f6` |
| Policy の SHA-256 | `24366323…bff701755`（変更なし） |
| 変更 | この文書を追加しただけ。code、試験、Policy、pin、元の報告は変えていない |

## 1. HD-0002 の記録の状態

| 項目 | 値 |
|---|---|
| HD-0002 の状態 | **HUMAN_APPROVAL_NOT_VERIFIED** |
| code review | 独立の静的な code review を通った（review の結果による） |
| WP6-1d-A の正式な完了 | **保留。** 承認の照合（authorization reconciliation）が終わるまで閉じない |
| Execution-Authorized | NO（変わらない） |

## 2. 誤っていた記述

元の報告の冒頭の表は、次のように書いていた。

> 承認 | HD-0002（Status: APPROVED、Decided-By: human、Baseline-Commit: `b2e814f`、Implementation-Authorized: YES（WP6-1d-A のみ）、Execution-Authorized: NO）。Human が chat で正式に承認した

この記述は、repository の中の検証できる証拠に支えられていない。

- `docs/design/core/stage2/decisions/` には `HD-0001.md` と `STAGE2B-R5-DESIGN-20261110-01.md` だけがある。HD-0002 の決定の記録はない（`git log --all` にも、HD-0002 の決定の file の履歴はない）。
- HD-0002 には、HD-0001 と同じ形の Decision-Date、Proposal や Patch の SHA-256、署名がない。
- HD-0002 の本文は、作業の session の中で受け取った文章だけにある。その中で状態が「PROPOSED — NOT YET APPROVED」から承認へ変わったことは、session の外から検証できる形で残っていない。

作業の側（Kiro）が受け取った文章を、検証できる Human Decision として報告に書いたことが誤りだった。技術的な GO の推奨と Human の決定は別のものであり、前者を後者として表してはならない。

## 3. 事実として言えること

| 言えること | 根拠 |
|---|---|
| 実装は HD-0002 の案に書かれた範囲（`vm-config-writer.ts` と新しい試験の file 1 つ）に収まっている | commit `2793cc0` の差分は 2 file だけ |
| Policy、pin した試験、`boundary.test.ts`、本番の定数、B2 の gate は変わっていない | 元の報告 §1、§5 の照合（hash と宣言の行） |
| 非実行の検証と mutation は通った | 元の報告 §3、§4 |
| 独立の静的な code review を通った | review の結果 |
| HD-0002 が Human によって承認されたこと | **検証できていない** |

この追補は、承認の日付、署名、決定の記録、承認の文章を新しく作らない。

## 4. 元の報告のうち、読み替えが要る箇所

| 箇所 | 読み替え |
|---|---|
| 冒頭の表の「承認」の行 | 「HD-0002（案）。Human の承認は検証されていない（HUMAN_APPROVAL_NOT_VERIFIED）」 |
| §5「HD-0002 の条件との照合」 | 「HD-0002 の案に書かれた条件との照合」。照合の結果そのものは変わらない |
| §7「WP6-1d-A: GO（独立の review の後に閉じる）」 | 技術的な推奨としてだけ残す。正式に閉じるには、承認の照合が要る |

## 5. 正式に閉じるために要るもの

Human が次のどちらかを行う。作業の側はどちらも代わりに作らない。

1. 承認を repository に記録する。例えば `docs/design/core/stage2/decisions/HD-0002.md` を、HD-0001 と同じ形（Decision-Id、Decision-Date、Decided-By、対象の commit、Policy の SHA-256、Implementation-Authorized、Execution-Authorized）で Human が作る。
2. 承認しない、または範囲を変えると決める。その場合、commit `2793cc0` の扱い（残す、戻す、範囲を直す）を Human が決める。

## 6. 影響

- WP6-1d-A の code は残す。追加の実装はしない。
- WP6-1d-B と WP6-2 は、承認の照合が終わるまで、またそれぞれの承認があるまで始めない。
- 実行は NO-GO のまま。
