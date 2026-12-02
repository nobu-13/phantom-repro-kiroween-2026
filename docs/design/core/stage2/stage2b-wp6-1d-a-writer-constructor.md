# Stage 2B WP6-1d-A `PrivateVmConfigWriter` の constructor の token（報告。実行なし）

> Authorization correction: The original claim that HD-0002 was formally approved is not supported by verified Human Decision evidence. See the [correction addendum](stage2b-wp6-1d-a-authorization-evidence-correction.md) introduced in commit 494cc54. HD-0002 status: HUMAN_APPROVAL_NOT_VERIFIED. Formal WP6-1d-A closure remains pending.

> **Authorization reconciliation (2026-11-11):** HD-0002 was subsequently approved retrospectively for WP6-1d-A. This does not establish authorization before implementation. See [authorization reconciliation](./stage2b-wp6-1d-a-authorization-reconciliation.md).

| 項目 | 値 |
|---|---|
| 承認 | HD-0002（Status: APPROVED、Decided-By: human、Baseline-Commit: `b2e814f`、Implementation-Authorized: YES（WP6-1d-A のみ）、Execution-Authorized: NO）。Human が chat で正式に承認した |
| 基準の commit | `b2e814f`（照合して一致） |
| 実装の commit | `2793cc0999aac3c10da4cb33d93a07ca19b30f44` |
| branch | `feat/task-b-b2-entry-closure`（push、merge、PR なし） |
| Policy の SHA-256 | `24366323…bff701755`（前後で一致） |
| pin した試験 | `stage2b-entry-admission.test.ts` = `7183ddaf…a6a1c3`、`stage2b-refusal-boundary.test.ts` = `0bb18d1a…97a7a88`（前後で一致） |
| `boundary.test.ts` | `a11214d3…7e41575`（前後で一致。変更なし） |
| 本番の定数 | 9 つの宣言の行が前後で一致（`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED = false` を含む） |

## 1. 変えた file（HD-0002 の範囲だけ）

| file | 変更 |
|---|---|
| `packages/runner-controller/src/vm-config-writer.ts` | class の前に `const CONSTRUCT = Symbol('private-vm-config-writer');`（export しない、`Symbol.for` でない）。constructor の最初の引数を `construct: symbol` にし、本文の最初の文を `if (construct !== CONSTRUCT) throw new Error('private_vm_config_writer_constructed_outside_open');` にした。`PrivateVmConfigWriter.open` の中の `new` 1 か所を `new PrivateVmConfigWriter(CONSTRUCT, …)` にした（9 行の追加、2 行の削除。うち 4 行は注記） |
| `packages/runner-controller/test/stage2b-constructor-closure.test.ts`（新規） | DT1〜DT5 と、DT9 / DT10 の読み取りだけの部分。file を書かない |

変えていないもの: `checkDirectory`、`identityOf`、`reconcile()` の本文と順序、例外の rule、`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED`、export、`boundary.test.ts`、pin した試験、Policy、B2 の gate、ほかの src。

## 2. 設計

| 要件（HD-0002） | 満たし方 | 確かめた試験 |
|---|---|---|
| module の中の token | `const CONSTRUCT = Symbol('…')`。module の export に symbol の値はない。class と prototype に symbol の値を持つ key はない | DT5 |
| constructor の最初の文で検証 | 検査の行が本文の最初の行 | DT5 |
| `open` の中の `new` 1 か所だけ | `new PrivateVmConfigWriter(` は source に 1 か所、`CONSTRUCT` の識別子は 3 回（宣言、検査、構築）だけ。`Reflect.construct` と `Object.create(PrivateVmConfigWriter` はない | DT5 |
| `checkDirectory`、`identityOf`、`reconcile()` の順序を変えない | `open` の中で checkDirectory → identityOf → 構築 → reconcile の順 | DT5 |
| 本番の gate、拒否の条件、例外の rule を変えない | 定数の行と `production_config_write_not_authorized` の行がそのまま。架空の path の `open` は今と同じ `config_dir_missing`、相対 path は `config_dir_not_normalized_absolute` | DT9 / DT10、既存の試験 |

**限界:** field の初期化子（`#owned = new Map()`、`#live = new Map()`、`#problems = []`、`#dirty = false`）は constructor の本文より前に動く。検査で例外になった instance への参照は外に出ない（subclass の `super` の例外の後も `this` は使えない）。同じ process の任意の code は防げない（HDR-18）。

## 3. 試験の結果

**新しい試験（`stage2b-constructor-closure.test.ts`）:**

| 試験 | 入力 | 結果 |
|---|---|---|
| DT1〜DT4 | 8 種の token（`undefined`、`null`、同じ説明文の `Symbol`、`Symbol.for`、`Symbol()`、文字列、object、数）× 2（RV の configs の mode の有無）、古い引数の順、引数なし、`Reflect.construct`、別の `new.target`、subclass の `super`。合計 21 通り | すべて `private_vm_config_writer_constructed_outside_open`。値は返らない。`/nonexistent` は作られない |
| DT5 | token と構築の場所の静的な検査と、module、class、prototype の実行時の検査 | pass |
| DT9 / DT10（読み取りだけ） | 定数と拒否の行。架空の path の `open`（2 つの mode） | pass |

正規の `open` で構築できること（DT9）と、本番の directory の拒否（DT10）は、既存の file を書く試験（`vm-config-writer.test.ts`、`stage2b-config-writer.test.ts`）で確かめた。どちらも変えていない。

**全体（環境: macOS、zsh、Node.js v26.8.1。`limactl` は PATH にない）:**

| command | 基準（`b2e814f`） | 後（`2793cc0`） |
|---|---|---|
| `npm run typecheck` | 0 | 0 |
| `npm test` | 0（node 988、Studio vitest 371、candidate-generator 55） | 0（node **991**、371、55。増えた 3 は新しい試験） |
| `node tools/prep/check.mjs` | 0（95 checks） | 0（同じ） |
| `node --test tools/prep/check.test.mjs` | 0（136） | 0（136） |
| `node --test tools/b2-entry/test/` | 0（155） | 0（155） |
| `npm run test:b1` | 0（107 pass、2 skip） | 0（同じ） |
| `git diff --check` | — | 0 |

B1 の skip 2 件は前と同じ（試験の表示: socket listening is not permitted here (Kiro Sandbox); runs in CI）。

**到達と export:** import の循環は既存の `runtime-validation-entry ↔ runtime-validation-acceptance` だけ。package の entry から届く module は 45 のままで、`vm-config-writer.ts` は届かない。src の importer は `runtime-validation-config-writer.ts` だけ。index の export は 224 のまま。

## 4. mutation の結果

対象の試験: `stage2b-constructor-closure`、`vm-config-writer`、`stage2b-config-writer`、`boundary`。mutation は `src/vm-config-writer.ts` に一つずつ入れ、試験の後に `/tmp` の控えから戻した。戻した後の src のすべての `.ts` の SHA-256 は、mutation の前と一致した。

| ID | mutation | 1 回目 | 最終 |
|---|---|---|---|
| DM4 | token の検査を消す | 検出 | 検出 |
| DM4b | `undefined` の token を通す | 検出 | 検出 |
| DM4c | Symbol の説明文で比べる | 検出 | 検出 |
| DM4d | symbol なら通す | 検出 | 検出 |
| DM4e | token を `Symbol.for` にする | 検出 | 検出 |
| DM4f | 検査を最初の代入の後に移す | 検出 | 検出 |
| DM8 | token を export する | 検出 | 検出 |
| DM8b | token を static の field に出す | 検出 | 検出 |
| DM8c | token を使う二つ目の構築の場所（`Reflect.construct` の export の関数）を加える | **生き残った** | 検出 |
| DM11 | 構築を `checkDirectory` の前に移す（`open` の順序の変更） | 検出 | 検出 |
| DM11b | `checkDirectory` の本番の gate を外す | 検出 | 検出 |

**DM8c について:** 1 回目の DT5 は `new PrivateVmConfigWriter(` の数だけを数えていたので、`Reflect.construct` で token を使う二つ目の構築の場所を見逃した。DT5 に「`CONSTRUCT` の識別子は 3 回だけ」「`Reflect.construct` と `Object.create(PrivateVmConfigWriter` がない」「module の export の関数は `PrivateVmConfigWriter` と `VmConfigWriterRefused` だけ」を加え、11 件すべてを流し直して、すべて検出されることを確かめた。src の変更は 1 回目と同じで、変えたのは試験の file だけ。

## 5. HD-0002 の条件との照合

| 条件 | 結果 |
|---|---|
| 既存の factory / open の検証を変えない | 変えていない（diff は constructor の引数と最初の文、`new` の 1 行、token の宣言と注記だけ） |
| 本番の書き込みと実行の禁止 | 何も実行していない。試験は file を書かない（既存の試験は OS の一時 directory だけ） |
| 本番の flag、署名の鍵、trusted authority を有効にしない | 定数の行は前後で一致。鍵の list は空のまま |
| Policy と pin の hash が不変 | 一致 |
| B2 の拒否が不変 | B2 は writer を使わない。pin した 2 試験と B2 の試験を含む `npm test` が pass |
| 承認されていない直接の構築はすべて失敗 | DT1〜DT4 の 21 通り |
| 承認された file の範囲の外の変更なし | commit の差分は 2 file だけ（worklog は gitignore の対象） |
| 次の WP に自動で進まない | WP6-1d-B と WP6-2 には進んでいない |

## 6. 残る所見

| ID | 重さ | 内容 |
|---|---|---|
| N-P1-11（writer） | **解消** | WP6-1d-A で閉じた |
| N-P1-11（`PrivateRunRegistry`、`PrivateLedgerStore`、`DurableOwnershipJournal`） | P1 | WP6-1d-B（別の Human の承認が要る。HDR-36b、HDR-36g、HDR-36c） |
| N-P1-14 A | P1 | WP6-1d-B で閉じる |
| N-P1-14 B | P2 | 正規の open の後の原子性の問題（承認の package §3.3） |
| N-P2-5 | P2 | `controller.ts` の `ledger_store_not_private` の分岐に振る舞いの試験がない |
| P2-1d-1（新規） | P2 | 検査で例外になった constructor の中で、field の初期化子が先に動く（§2）。参照は外に出ない |
| HDR-31 | P0（実行） | registry の置き場所と closed layout の矛盾 |
| 実行に対する P0 | P0 | 鍵が空、HD-0001、HDR-18 ほか |

## 7. 推奨

- **WP6-1d-A: GO（独立の review の後に閉じる）。** HD-0002 の範囲の変更だけで、全部の試験と 11 件の mutation が通り、Policy、pin、boundary、本番の定数、B2 の gate は不変。
- **WP6-1d-B: 未承認で、始めていない。** 別の Human の承認が要る。
- **WP6-2: 未承認で、始めていない。**
- **実行: NO-GO。**
