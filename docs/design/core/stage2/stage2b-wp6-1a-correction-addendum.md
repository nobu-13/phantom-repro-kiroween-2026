# Stage 2B WP6-1a 報告の訂正の追補（2026-11-10）

対象: `docs/design/core/stage2/stage2b-wp6-1a-authority-hardening.md`（commit `86d0c4c`）。元の報告は書き換えない。元の報告の冒頭に、この追補への参照を一行だけ加えた。

## 1. 誤っていた主張

WP6-1a の報告は次のように書いていた。

- §2: 「`REAL_GATED` と `REAL_WITH_TEST_ADAPTER` は、2 つの transport の class の private field になった。付ける関数はない。`REAL_GATED` の instance を作れるのは `fromExecutionDecision` だけ」
- §8 #1: 「任意の `REAL_GATED` の偽造: 不可。…private field は constructor でしか付かない」

**WP6-1c（commit `c197839`）の前は、この主張は誤りだった。** constructor は TypeScript の `private` で宣言されていただけで、実行時には誰でも `new` で呼べた。そのため、`fromExecutionDecision` の検査を通らずに、`REAL_GATED` の分類を持つ `AsyncRealLimaTransport` の instance を作れた。`RealLimaTransport` も、登録していない adapter の上で `REAL_WITH_TEST_ADAPTER` の instance を作れた。

WP6-1a の試験 T1 / T18 は export の一覧を調べただけで、`new` を試していなかった。

## 2. 見つけた方法

- WP6-2 の lease の設計（commit `3f075ad`）で、class の constructor を authority に使うかどうかを調べたときに、TS の `private constructor` が実行時に何も守らないことに気づいた。
- 合成の値で確かめた（`run` は呼ばず、OS の操作もしていない）。WP6-1c の基準（`3f075ad`）での結果:

| 構築 | 結果 |
|---|---|
| `new AsyncRealLimaTransport(adapter, {}, { decision: 'AUTHORIZED' }, 'REAL_GATED')` | 作れた。`transportAuthorityOf` = `REAL_GATED` |
| `new RealLimaTransport(adapter, {}, 'REAL_WITH_TEST_ADAPTER')`（未登録の adapter） | 作れた。`transportAuthorityOf` = `REAL_WITH_TEST_ADAPTER`、backend の判断 = 受け入れ |
| adapter の呼び出し | 0 回 |

## 3. 保たれていた下流の防御

分類、実行の認可、OS の操作の成功は別の性質である。偽の分類を持てても、後の二つは満たせなかった。

| 性質 | 何で決まるか | 偽の `REAL_GATED` の instance では |
|---|---|---|
| (a) `REAL_GATED` の分類を持つ | instance の private field `#authority` | **持てた**（欠陥） |
| (b) 実行の認可を持つ | `#executionPermitted`: `REAL_EXECUTION_ENABLED`（false）、`isExecutionDecisionAuthorized(decision)`（発行済みの decision だけ。偽の decision は false）、`isApprovedProcessAdapter(adapter)`（承認済みの集合は空）の三つが全部 true | 持てなかった。`run` は adapter を呼ぶ前に `EXECUTION_NOT_AUTHORIZED` を返す |
| (c) OS の操作に成功する | 承認済みの adapter が、OS の primitive（`os-process-binding.ts`、src から import されない）を使うこと | できなかった。承認済みの adapter も primitive もない |

ほかの下流の拒否も保たれていた。
- backend: `REAL_GATED` の分類は `real_transport_not_authorized` で拒否（B2 の 2 つの定数が false）。
- measured evidence: `adapterApproved` が false なので `approved_os_process_adapter` が missing。
- smoke: 発行済みの ELIGIBLE がないので `unverified`。

偽の `REAL_WITH_TEST_ADAPTER` の instance は backend が受け入れた。しかし `run` は `isTestProcessAdapter(adapter)` を確かめるので、未登録の adapter では何も起きない。登録した adapter なら、正規の `withTestAdapter` で同じものが作れる。そのため、権限は増えていなかった。

**結論:** 実行の可能性は増えていなかった。ただし「分類を偽造できない」という主張と、その試験は誤っていた。

## 4. 直したこと（WP6-1c）

- 2 つの class に、module の中だけの構築の token（`const CONSTRUCT = Symbol('…')`。export しない、object に付けない、`Symbol.for` でない）を入れた。
- constructor の最初の引数を token にし、最初の文で `if (token !== CONSTRUCT) throw …` を行う。authority を代入する前に失敗する。
- token を持つのは、review 済みの factory だけ: `AsyncRealLimaTransport.fromExecutionDecision`、`AsyncRealLimaTransport.withTestAdapter`、`RealLimaTransport.withTestAdapter`。factory の既存の検査は同じ文字列のまま。

## 5. 新しい実行時の試験の結果

`stage2b-authority-closure.test.ts` で、T1 / T18 を「直接の構築」も試すように直した。T20〜T23 を加えた。

| 試験 | 内容 | 結果 |
|---|---|---|
| T1 / T18 | 直接の構築 35 通りがすべて例外 | pass |
| T20 | token なし、偽の Symbol（同じ説明文）、`Symbol.for`、`undefined`、`null`、文字列、object、古い引数の順、引数なし、`Reflect.construct`、別の `new.target`、subclass。`REAL_GATED` と `REAL_WITH_TEST_ADAPTER` の両方を要求する。登録済みの adapter でも開かない。値は返らず、adapter の呼び出しは 0 | pass |
| T21 | class、prototype、正規の instance に symbol の値を持つ key がない。token は一つの `Symbol(…)` で export されない。検査は constructor の最初の文。`new <Class>(CONSTRUCT,` は factory の数だけ | pass |
| T22 | 登録済みの adapter なら test の factory は動く。未登録なら拒否。本番の factory は拒否する。adapter の呼び出しは 0 | pass |
| T23 | backend は look-alike の 10 種を `transport_not_authorized` で拒否し、正規の test の instance を受け入れる。adapter の呼び出しは 0 | pass |

## 6. 残る限界

- 同じ process の任意の code（loader、built-in の書き換え、src の編集）は防げない（HDR-18）。
- class の field の初期化は constructor の本文より前に行われる。そのため、token の検査で例外になった instance にも、内部では空の private field ができる。ただし例外で `new` が終わるので、その instance に届く参照はない（subclass の `super` が例外を投げると、`this` は使えない）。
- 同じ欠陥の形は、ほかの 4 つの class に残っている（`PrivateRunRegistry`、`PrivateLedgerStore`、`DurableOwnershipJournal`、`PrivateVmConfigWriter`）。この追補の範囲では直していない（WP6-1c の報告 §6、HDR-36）。
