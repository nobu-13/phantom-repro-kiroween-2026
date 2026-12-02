Decision-Id: HD-0023-T3-addendum
Decision-Status: APPROVED — T3-LIMITED ADDITIONAL AUTHORIZATION
Decided-By: human (no-isa)
Parent-Decision: HD-0023 (unchanged by this record)
Baseline-Commit: 9eadd0db6d3b7179d224d2a0f8106313d728142c
Scope: MVP_NODE_LOCAL_FOUR_CELL_CODE_ONLY
Execution-Authorized: NO
Signature: NONE
Recorded-By: Kiro, from the human's explicit written instruction in the working session ("Phantom Repro — T3 Additional Authorization & Full Autonomous Development", section 1). This record is committed alone, before any T3 product code change.

# HD-0023 T3 限定追補

## 1. 位置付け

- HD-0023 の T3（CLI）に限定した追加 Human Authorization。no-isa の本指示による明示承認であり、Kiro が作成・推定・代行した承認ではない。
- HD-0023 本文、`prep-policy.json`（`implementationDenied`、既存5件の例外、Gate、実行フラグ）、Steering、Verifier の判定条件、安全 Gate は変更しない。
- 目的：CLI（`packages/synthetic-cli/**`）から既存の Case Intake、Phantom Engine、Four-Cell Plan を、実行権限を伴わない純粋な API として呼び出すこと。

## 2. 承認された Import（CLI の許可 Import への追加、この5つのみ）

| specifier | 利用範囲 |
|---|---|
| `../../runner-controller/src/case-intake.ts` | Case Package の検証と Reference Bundle 生成 |
| `../../runner-controller/src/four-cell-plan.ts` | Draft 生成、Candidate 結合、検証 |
| `../../candidate-generator/src/phantom-engine.ts` | P0 / P1 生成、Candidate 検証 |
| `../../candidate-generator/src/static-policy.ts` | `loadStaticPolicy()` と固定された Policy 識別情報 |
| `../../candidate-generator/src/canonical-json.ts` | 既存の `sourceTreeDigest()` による Code Digest 算出 |

禁止：`candidate-generator/src/index.ts` 全体、`runner-controller/src/index.ts`、Runner の Controller・Executor・Execution Gate・Lima Backend その他の Runner / Generator モジュールへの Import、動的 Import。

## 3. 承認された読み取り対象（読み取り専用）

1. Static Policy：`packages/candidate-generator/fixtures/config/candidate-static-policy.v1.json` のみ。
   - CLI 引数から Policy Path を指定できない。存在・通常ファイル・非 Symlink を確認する。
   - `loadStaticPolicy(bytes)` を使い、固定 SHA-256 の照合は同関数に任せる。`expectedSha256` を上書きしない。
   - 不一致は fail-closed。Fake Policy・独自に組み立てた Policy は使わない。Engine の `engine_policy_not_loaded` 検査は変更しない。
2. Engine Code Digest：`packages/candidate-generator/src/` 直下の `.ts` ファイルのみ。
   - 既存の `sourceTreeDigest()` を再利用する。既存 Runner の Code Digest 規則との一致を試験する。
   - 任意のユーザー指定パス・Symlink・固定ディレクトリ外へのアクセスは禁止。一覧は決定的にソートする。不一致は拒否。Source File は変更しない。
   - 既存の Code Digest 契約は変更しない。
3. 同梱 Case Package：`packages/synthetic-cli/fixtures/**`。
   - 新規 Fixture はこのディレクトリ内だけに追加する。CLI 引数から任意の Case Package を読み込む機能は作らない。
   - 同梱データも path、Digest、サイズ、形式を検証する。既存 candy-counter fixture との互換性を維持する。

## 4. Static Boundary Test の限定変更

対象：`packages/synthetic-cli/test/static-boundary.test.ts`

- 第2節の5モジュールを Import Allowlist に追加する。それ以外の Runner / Generator への Import は禁止のまま。
- 新規 `src/case-flow.ts` を Source Allowlist に追加する。必要な同梱 Fixture のみ Fixture Allowlist に追加する。
- Network、子プロセス、動的 Import、実行 Gate、Measured Evidence 関連の禁止は維持する。
- 追加した許可対象以外の Import を拒否できる負例試験を実装する。既存の安全境界を包括的に緩和しない。

## 5. 引き続き禁止するもの

Candidate・参照コード・VM・Guest の実行、Network、子プロセス、実行フラグ・安全 Gate の変更、Measured PASS / Measured Evidence の発行、未実行の結果を成功として表示すること、依存の追加、Git push。
この追補により新たな Policy 違反が判明した場合は、迂回せず停止する。

## 6. Commit の分離

この追補記録を1つの Commit とし、T3 の製品コード・試験の変更は別の1つの Commit とする。

S6=NOT_REVIEWED、Gate 1=PENDING_HUMAN_VERIFICATION、Gate 2=NOT_COMPLETED、Gate 3=NO-GO（変更しない）。
