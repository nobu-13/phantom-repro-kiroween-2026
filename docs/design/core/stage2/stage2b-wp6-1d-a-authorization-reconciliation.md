# Stage 2B WP6-1d-A 承認の照合の記録（2026-11-11）

| 項目 | 値 |
|---|---|
| 決定の記録 | [`decisions/HD-0002.md`](decisions/HD-0002.md)（`Decision-Type: RETROSPECTIVE_APPROVAL`、`Decision-Status: APPROVED_RETROSPECTIVELY`、`Decision-Date: 2026-11-11`、`Decided-By: human`、`Execution-Authorized: NO`） |
| 承認された実装 | commit `2793cc0999aac3c10da4cb33d93a07ca19b30f44`（基準 `b2e814f3d7726ebaf32241fd9adecb712d96920b`） |
| 関係する文書 | [元の報告](stage2b-wp6-1d-a-writer-constructor.md)（commit `00c21cd`、題名の下の notice は commit `be6ef61`）、[承認の証拠の訂正の追補](stage2b-wp6-1d-a-authorization-evidence-correction.md)（commit `494cc54`）。どちらも本文を変えずに残す |
| 照合した事実 | HEAD に `2793cc0`、`00c21cd`、`494cc54`、`be6ef61` が含まれる。`prep-policy.json` の SHA-256 は `24366323ad6cbc0e47102ae1cd47e3c1dd281b47b93a8c4e433d5e3bff701755` のまま |
| 日付について | `2026-11-11` は Human が示した決定の日付をそのまま記録した。記録を書いた作業の環境の日付は 2026-11-10 と表示されていた。作業の側は、決定の日付を確かめる手段を持たない |

## 1. 経緯

1. WP6-1d-A の実装（`2793cc0`）と元の報告（`00c21cd`）は、HD-0002 が Human に承認されたと書いていた。
2. その承認の主張は、検証できる Human Decision の証拠に支えられていなかった。追補（`494cc54`）で HD-0002 を `HUMAN_APPROVAL_NOT_VERIFIED` と記録し、元の報告の題名の下に notice を加えた（`be6ef61`）。
3. その後、2026-11-11 に Human が、review を受けた WP6-1d-A の実装を**遡って承認**した。この決定を `decisions/HD-0002.md` に記録した。

## 2. この照合が意味すること

| 言えること | 言えないこと |
|---|---|
| WP6-1d-A は技術的な review を通り、2026-11-11 に Human が遡って承認した（`APPROVED_RETROSPECTIVELY`） | 実装の前に承認があったこと。`HD-0002.md` は `Prior-Authorization-Established: NO` と記録する |
| 承認の範囲は WP6-1d-A だけ（`PrivateVmConfigWriter` の constructor の token、その非実行の試験、既存の検証と mutation の結果、関係する報告と訂正） | WP6-1d-B、WP6-2、実行の承認。どれも含まない |
| 決定の記録は Human の決定の文章を写したもの | 手書きや暗号の署名があること（`Signature: NONE`） |

**残す履歴の欠落:** WP6-1d-A は、実装の時点では検証できる承認なしに行われた。遡りの承認はその欠落を埋めない。欠落は記録として残す。

## 3. WP6-1d-A の状態

| 項目 | 状態 |
|---|---|
| 技術的な review | 通った |
| Human の承認 | 遡りの承認（2026-11-11、`APPROVED_RETROSPECTIVELY`） |
| 実装の前の承認 | なし（履歴の欠落として残す） |
| Execution-Authorized | NO |
| 元の報告の notice の「Formal WP6-1d-A closure remains pending」 | 書いた時点の状態として残す。現在の状態はこの記録による |

## 4. 変えていないもの

source、試験、Policy、pin した試験、元の報告、訂正の追補は変えていない。WP6-1d-B と WP6-2 は始めていない。実行は NO-GO のまま。
