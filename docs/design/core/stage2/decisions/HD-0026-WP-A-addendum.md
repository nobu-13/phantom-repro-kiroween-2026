Decision-Id: HD-0026-WP-A-addendum
Decision-Status: APPROVED — CONTRACT REVISION, CODE ONLY
Decided-By: human (no-isa)
Date: 2026-11-17
Authorization: HD-0026-WP-A-CONTRACT_REVISION_CODE_ONLY
Parent-Decision: HD-0026-a (unchanged by this record)
Baseline-Commit: 76b5c31dccbf6c4f81135cfe752d4a024cfd085e
Execution-Authorized: NO
Signature: NONE
Recorded-By: Kiro, from the human's explicit written instructions in the working session ("HD-0026 WP-A Contract Revision", sections 1–10). This record is committed alone, before the contract revision.

# HD-0026 WP-A 追補：実在 OSS 固定ケースの Contract Revision

## 1. 位置付け

- HD-0026-a で採用された改訂方針を実装する WP-A の Code-only 承認。no-isa の明示指示による。
- Reference、Candidate、VM、Guest の実行権限は承認しない。WP-B への着手は承認しない。
- Verifier、Generator 本体、Policy、Gate、Runtime、Studio は変更しない。

## 2. 改訂内容（実在 OSS 固定ケース `strip-final-newline` v3.0.0 → v4.0.0 のみ）

- `mode.entry`：`bug_reproduction` → `change_comparison`
- `contractVersion`：`1.0.0` → `1.1.0`
- `limitations`：バージョン間の振る舞いの変更であり、バグであるとは立証されていないことを追記
- 合成ケース `trim-final-cr` の契約は変更しない。

## 3. Harness Review Evidence

- `authoredBy:'agent'` を維持する。Review Decision ID は `HD-0026-a`。Review の対象と範囲を Evidence に記録する。
- 実ケースの Evidence に「Human Review 待ち」という古い状態を残さない。
- Harness 3ファイルのバイト列と SHA-256 は変更しない。Review の承認を実行権限として扱わない。来歴と保証状態を引き上げない。

## 4. Case 受入条件

bug-cr：CHANGED、ctl-lf：UNCHANGED、ctl-crlf：UNCHANGED、ctl-plain：UNCHANGED。いずれも `PREDICTED_NOT_MEASURED`。Verifier とは独立に保持し、今回は PASS と判定しない。

## 5. Digest と Evidence

契約変更に依存する Digest（ReproContract、Case、Reference Bundle、Candidate Manifest、Candidate、Plan、Evidence の関連値）をすべて再計算し、変更前後と理由を報告する。検証条件は緩めない。実ソース9ファイルと Harness 3ファイルの内容と SHA-256 は変更しない。

## 6. 許可された変更ファイル

| パス | 範囲 |
|---|---|
| `docs/design/core/stage2/decisions/HD-0026-WP-A-addendum.md` | 本記録 |
| `packages/runner-controller/test/fixtures/case-intake/real-oss-case.ts` | 実ケースの契約改訂と Harness Review の記録 |
| `packages/runner-controller/test/fixtures/case-intake/real-oss/strip-final-newline/evidence.json` | Evidence の更新 |
| `packages/runner-controller/test/case-intake.test.ts` | 試験 |

これ以外のファイルが必要な場合は、手を付ける前に停止し理由を報告する。

## 7. Commit の分離

(1) 本記録、(2) Contract Revision・Fixture・Evidence・Tests。Git push はしない。

S6=NOT_REVIEWED、Gate 1=PENDING_HUMAN_VERIFICATION、Gate 2=NOT_COMPLETED、Gate 3=NO-GO（変更しない）。
