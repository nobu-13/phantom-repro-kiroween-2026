# Stage 2B WP6-1d-B 3 つの class の constructor の token（報告。実行なし）

| 項目 | 値 |
|---|---|
| 承認 | [`decisions/HD-0003.md`](decisions/HD-0003.md)（`Decision-Status: APPROVED`、`Decision-Date: 2026-11-11`、`Decided-By: human`、`Scope: WP6-1d-B ONLY`、`Implementation-Authorized: YES`、`Execution-Authorized: NO`）。Human の承認の文章を改変せずに写した記録を、実装より前の別の commit `e1efe31b75090bdf0caeda07efba07d97f71b69b` にした。その commit が HEAD に入ったことを確かめてから実装を始めた |
| 基準の commit | `d069aef053aca3a47acae6fb355f6ab9c29cdffc`（照合して一致） |
| 実装の commit | `1a2578e7c552a072751e48ff8ab20e32899cec05` |
| branch | `feat/task-b-b2-entry-closure`（push、merge、PR なし） |
| Policy の SHA-256 | `24366323…bff701755`（前後で一致） |
| pin した試験 | `7183ddaf…a6a1c3`、`0bb18d1a…97a7a88`（前後で一致） |
| 本番の定数 | 9 つの宣言の行が前後で一致 |

## 1. 変えた file（HD-0003 §1 の範囲だけ）

| file | 変更 |
|---|---|
| `src/run-registry.ts` | `const CONSTRUCT = Symbol('private-run-registry');`。constructor を `(construct: symbol, root, repositoryRoot, lockToken)` にし、最初の文で `if (construct !== CONSTRUCT) throw new Error('private_run_registry_constructed_outside_open');`。`#token = lockToken`。`open` の中の `new` に `CONSTRUCT` を渡す |
| `src/private-ledger-store.ts` | 同じ形（`'private-ledger-store'`、`private_ledger_store_constructed_outside_open`、`lockToken`） |
| `src/ownership-journal.ts` | 同じ形（`'durable-ownership-journal'`、`durable_ownership_journal_constructed_outside_open`）。検査は `#fd` を代入する前 |
| `test/stage2b-constructor-closure.test.ts` | WP6-1d-B の非書き込みの試験を末尾に 3 つ加えた（117 行の追加、削除 0。WP6-1d-A の部分は変えていない） |
| `test/stage2b-constructor-closure-io.test.ts`（新規） | DT6、DT7、DT9〜DT12 の書き込みの部分。OS の一時 directory だけ |
| `test/boundary.test.ts` | `WRITING_TESTS` に `test/stage2b-constructor-closure-io.test.ts` の 1 行だけ（追加 1、削除 0） |

source の差分は 3 file で、合計 30 行の追加と 8 行の削除（うち 12 行は注記）。

**変えていないもの:** `PrivateRunRegistry.open`、`PrivateLedgerStore.open`、`openPrivateLedgerStore`、`DurableOwnershipJournal.open` の検査と順序。lock の作成と random の lock の token。ownership の扱い。拒否の rule。`breakStaleRegistryLock`、`breakStaleLedgerLock`。`instanceof` の 7 か所。import、export、index。Policy、pin した試験、B2 の gate、本番の定数。

## 2. 設計の要点

| 要件（HD-0003） | 満たし方 | 試験 |
|---|---|---|
| 直接の `new` による検査の迂回を防ぐ | 各 class の module の中の token。constructor の最初の文で検査 | DT1〜DT4（3 class × 14 通り = 42） |
| 正規の open / factory からだけ構築 | `CONSTRUCT` の識別子は各 file で 3 回（宣言、検査、`open` の中の構築 1 か所）。`Reflect.construct` なし、`Symbol.for` なし、export なし | DT5 |
| 構築の token と lock の token を分ける | 引数を `construct` と `lockToken` に分けた。lock の token は今と同じく `open` の `randomUUID()`。lock の token を知っていても構築できない | DT5、DT11 |
| journal の fd の所有を変えない | 検査は `#fd` の代入の前。拒否された構築に渡した fd は呼び出し側のもので、書き込みも close もできる | DT5、DT12 |
| 既存の検査の順序、拒否の条件、B2 の gate を変えない | `open` の本文は `new` の引数を除いて同じ | DT9〜DT11、既存の試験 |
| 新しい本番の authority の発行の経路を加えない | export、関数、定数は増えていない。index の export は 224 のまま | §5 |

**限界:** field の初期化子（registry の `#open = true`、journal の `durable = true` と `#broken = false`、store の `#open = true`）は constructor の本文より前に動く。検査で例外になった instance への参照は外に出ない。同じ process の任意の code は防げない（HDR-18）。

## 3. 試験の結果

**新しい試験:**

| 試験 | file | 内容 | 結果 |
|---|---|---|---|
| DT1〜DT4 | 非書き込み | 3 class それぞれに、9 種の token（`undefined`、`null`、同じ説明文の `Symbol`、`Symbol.for`、`Symbol()`、文字列、object、数、呼び出し側が選んだ lock の token の文字列）、古い引数の順、引数なし、`Reflect.construct`、別の `new.target`、subclass。合計 42 通り | すべて例外。値は返らない。`/nonexistent` は作られない |
| DT5 | 非書き込み | token の宣言、使用の回数、export、`Symbol.for`、`Reflect.construct`、構築の場所、検査が最初の文、lock の token の出どころ、journal の fd の代入の位置 | pass |
| DT6〜DT8 | 非書き込み | `Object.create` の look-alike: registry は `isHeld()` が false で `audit()` は `TypeError`。store は `isHeld()` が false で `durable_private_ledger` が missing。journal は `journal_not_issued_durable_journal`。`instanceof` の 7 か所の行がそのままであることの静的な検査 | pass |
| DT9 | IO | 正規の `open`、`beginRun`（store と journal を開く）、`closeRun`（journal の fd を閉じ、ledger の lock を外す）、`close`（registry の lock を外す）、開き直しで `audit()` が空 | pass |
| DT10 | IO | test root でない owner-only の directory: registry と ledger store の `open` は `production_private_ledger_write_not_authorized`。directory は空のまま | pass |
| DT11 | IO | 二つ目の session は `registry_locked`。lock の file は UUID の一行。本物の lock の token を知っていても構築できず、本物の session は lock を持ったまま。run の ledger store も同じ（`ledger_locked`） | pass |
| DT6 / DT7 | IO | 正規の instance の Proxy: registry は held でなく、`consumedNonces()` は `TypeError`。store の Proxy は `durable_private_ledger` が missing | pass |
| DT12 | IO | 試験が開いた fd を、5 通りの拒否される構築に渡す。その後も呼び出し側が書いて閉じられ（EBADF なし）、file の中身は呼び出し側の書いた bytes だけ | pass |
| DT13 | — | B2 と pin した試験の回帰 | §3 の全体の結果 |

**全体（環境: macOS、zsh、Node.js v26.8.1。`limactl` は PATH にない）:**

| command | 基準（`e1efe31`） | 後（`1a2578e`） |
|---|---|---|
| `npm run typecheck` | 0 | 0 |
| `npm test` | 0（node 991、Studio vitest 371、candidate-generator 55） | 0（node **999**、371、55。増えた 8 は新しい試験 3 + 5） |
| `node tools/prep/check.mjs` | 0（95 checks） | 0（同じ） |
| `node --test tools/prep/check.test.mjs` | 0（136） | 0（136） |
| `node --test tools/b2-entry/test/` | 0（155） | 0（155） |
| `npm run test:b1` | 0（107 pass、2 skip） | 0（同じ） |
| `git diff --check` | — | 0 |

B1 の skip 2 件は前と同じ（試験の表示: socket listening is not permitted here (Kiro Sandbox); runs in CI）。

## 4. mutation の結果

一時的な変更は、承認された 3 つの source の file だけに入れた（HD-0003 §3）。対象の試験: 2 つの closure の試験、`run-registry`、`private-ledger-store`、`durable-ownership`、`boundary`、`os-process-binding`、`stage2b-clock-registry`。一つずつ入れ、`/tmp` の控えから戻した。戻した後の src のすべての `.ts` の SHA-256 は、mutation の前と一致した。mutation の実行の後、repository の中に余計な file はなかった（`git status --ignored` で確認）。

| ID | mutation | 結果 |
|---|---|---|
| DM1 | registry の token の検査を消す | 検出 |
| DM2 | ledger の token の検査を消す | 検出 |
| DM3 | journal の token の検査を消す | 検出 |
| DM5 | registry の検査を Symbol の説明文の比較に弱める | 検出 |
| DM6 | ledger の token を `Symbol.for` にする | 検出 |
| DM7 | journal の検査を fd の代入の後に移す | 検出 |
| DM9 | registry が呼び出し側の lock の token の文字列を構築の token として受ける | 検出 |
| DM10 | `PrivateRunRegistry.open` の `checkRoot` を外す | 検出 |
| DM13（追加） | ledger の token を export する | 検出 |
| DM14（追加） | journal に、token を使う二つ目の構築の場所（`Reflect.construct`）を加える | 検出 |
| DM15（追加） | journal の検査が `undefined` の token を通す | 検出 |
| DM16（追加） | registry の検査を「symbol なら通す」に弱める | 検出 |
| DM17（追加） | ledger store の本番の gate を外す | 検出 |
| DM18（追加） | registry の lock の token を構築の token から作る（lock の token の分離を壊す） | 検出 |

14 件すべて検出した。

**DM4、DM8、DM11** は writer の mutation で、WP6-1d-A で行った。**DM12**（`controller.ts` の `instanceof` を外す）は HD-0003 §3 のとおり行っていない。代わりに DT6〜DT8 の中で、7 か所の `instanceof` の行がそのまま残ることを静的に確かめた。限界: `controller.ts` の `ledger_store_not_private` の分岐は permit の検査の後にしか届かないので、振る舞いの試験はない（N-P2-5）。静的な検査は行の存在を確かめるだけで、その分岐の動作は確かめない。

## 5. 監査

| 観点 | 結果 |
|---|---|
| Policy | `prep-policy.json` の SHA-256 は不変。`implementationDenied` の操作は行っていない。本番の root への書き込みはない（IO の試験は OS の一時 directory だけ） |
| pin した試験 | 2 つの hash は不変。どちらも pass |
| boundary | `WRITING_TESTS` の 1 行の追加だけ。ほかの規則は変えていない。新しい IO の試験は hardening の fixture の一時 directory だけを使う |
| import graph | 循環は既存の `runtime-validation-entry ↔ runtime-validation-acceptance` だけ。package の entry から届く module は 45 のまま。3 つの file の import は変えていない |
| export | 増えていない。index の export は 224 のまま。`CONSTRUCT` はどこからも export されない |
| 本番の flag | 9 つの宣言の行が前後で一致 |
| B2 | `open` の本文、lock、ownership、拒否の rule、`instanceof` の判断、`breakStale*Lock` は不変。pin した refusal の試験、`execution-orchestrator`、`async-orchestrator`、`execution-gate`、`durable-ownership`、`os-process-binding` の試験は pass |
| 範囲 | 実装の commit の差分は HD-0003 §1 の 6 file だけ |
| 自己監査 | 新しい P0 / P1 の問題はない。止まる条件（HD-0003 §7）には当たらなかった |

## 6. 残る所見

| ID | 重さ | 内容 |
|---|---|---|
| N-P1-11 | **解消** | 2 つの transport（WP6-1c）、writer（WP6-1d-A）、registry、ledger store、journal（WP6-1d-B）のすべてで、直接の構築を閉じた |
| N-P1-14 A | **解消** | 直接の構築の registry による、権限のない directory への部分的な書き込みには届かなくなった |
| N-P1-14 B | P2 | 正規の open の後の原子性の問題（承認の package §3.3）。HD-0003 で修正を禁じたので変えていない |
| N-P2-4 | P2 | 本番の root の由来の印がない（readiness の `nonce_registry`、measured-evidence の `durable_private_ledger`）。WP6-5R |
| N-P2-5 | P2 | `controller.ts` の `ledger_store_not_private` に振る舞いの試験がない。DM12 は静的な検査だけ |
| P2-1d-2（新規） | P2 | 例外になった constructor の中で field の初期化子が先に動く（§2）。参照は外に出ない |
| HDR-31 | P0（実行） | registry の置き場所と closed layout の矛盾 |
| 実行に対する P0 | P0 | 鍵が空、HD-0001、HDR-18 ほか |

## 7. 推奨

- **WP6-1d-B: GO（独立の review の後に閉じる）。** HD-0003 の範囲だけの変更で、全部の試験と 14 件の mutation が通り、Policy、pin、B2、本番の定数は不変。
- **WP6-1d 全体:** A（HD-0002、遡りの承認）と B（HD-0003、事前の承認）で、HDR-36 の 4 class の constructor の閉じ込めが終わった。
- **WP6-2: 未承認で、始めていない。**
- **実行: NO-GO。** HD-0003 の承認は WP6-1d-B の実装だけを対象とする。
