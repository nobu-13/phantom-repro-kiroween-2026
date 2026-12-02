# Stage 2B WP6-1a transport と orchestrator の authority の強化（報告。実行なし）

> **訂正あり（2026-11-10、WP6-1c）:** §2 と §8 #1 の「`REAL_GATED` の instance を作れるのは `fromExecutionDecision` だけ」は、WP6-1c の前は誤りだった（TS の `private constructor` は実行時に `new` で呼べた）。本文は当時のまま残す。訂正の内容は `stage2b-wp6-1a-correction-addendum.md` を参照。

| 項目 | 値 |
|---|---|
| 基準の commit（review 済み） | `8c809e2ae6a62a68fbc36979c436c4884fc86d99` |
| 実装の commit | `c43fbbda12a518104ce7281f3d070222a0ff5190` |
| branch | `feat/task-b-b2-entry-closure`（push、merge、PR なし） |
| Human Decision | HD-0001（`Execution-Authorized: NO`） |
| 承認された範囲 | WP6-1a のみ。HDR-15r3、R4-C1〜C5、HDR-30 = V-P、任意の 5b を含める、5c は延期、B2 の module は authority の強化だけ、boundary の変更は r4 §7.4 だけ |
| Policy の SHA-256 | `24366323…bff701755`（前後で一致） |
| pin した試験 | `stage2b-entry-admission.test.ts` = `7183ddaf…a6a1c3`、`stage2b-refusal-boundary.test.ts` = `0bb18d1a…97a7a88`（前後で一致。変更なし） |

## 1. 変えた file

| file | 変更 |
|---|---|
| `src/async-process-transport.ts` | `readonly #authority: 'REAL_GATED' \| 'REAL_WITH_TEST_ADAPTER'` を private constructor の引数で決める。`static authorityOf(t)`（`#authority in t` の brand の検査）。`#executionPermitted` は `this.#authority` を読む。`recordTransportAuthority`、`transportAuthorityOf` の import を外した。`fromExecutionDecision` の guard の行は同じ文字列 |
| `src/process-transport.ts` | `readonly #authority: 'REAL_WITH_TEST_ADAPTER'` と `static authorityOf`。`REAL_GATED` の分岐、`#decision`、gate の import を消した。`sync_transport_retired` の throw は同じ |
| `src/transport-authority.ts` | `recordTransportAuthority` と `transportAuthorityOf` を消した。TEST_DOUBLE だけの `TEST_TRANSPORTS`（WeakMap）、検査なしの `recordTestTransportEntry`（view だけが呼ぶ）、`testTransportAuthorityOf`。adapter と primitive の集合は変更なし（`new WeakSet<object>()` は 3 つのまま） |
| `src/transport-authority-view.ts`（新規） | import は `async-process-transport`、`process-transport`、`transport-authority` の 3 つだけ。`transportAuthorityOf` は本物の class を先に読む。`recordTestTransport` は本物の class の brand、または `instanceof` が一致する object を `transport_is_real_class` で拒否する。index からは export しない |
| `src/lima-backend.ts` | `transportAuthorityOf` を view から import。`checkTransportAuthority` は純粋な `backendTransportRule(authority)` に委ねる（V-P）。B2 の 2 つの定数の条件は同じ式 |
| `src/measured-evidence.ts` | view から import。5b: 89 行の `instanceof` を `AsyncRealLimaTransport.authorityOf(f.transport) !== undefined` に変えた |
| `src/smoke-one-vm.ts` | view から import。`evidenceClassOf` は純粋な `smokeEvidenceClassFor(authority, measured)` に委ねる（V-P）。`REAL_GATED` の行は同じ文字列 |
| `src/execution-orchestrator.ts` | `transportAuthorityOf` の import 先を view に変えただけ |
| `src/trusted-capabilities.ts` | `markProductionOrchestratorCapabilities` を消した。`EXECUTION_ORIGIN`（実行の capability の集合だけ。書くのは `issueTestExecutionCapabilities` の `'TEST'` だけ）と `TEST_ORCHESTRATORS`（WeakSet）に分けた。`isTestOrchestratorCapabilities` を加えた。`capabilityOrigin` は `EXECUTION_ORIGIN` だけを読む |
| `src/async-execution-orchestrator.ts` | `orchestratorOrigin(caps)`（`caps === PRODUCTION_CAPABILITIES` なら PRODUCTION、`TEST_ORCHESTRATORS` なら TEST）を、wiring より前に置いた（R4-C2）。`PRODUCTION_CAPABILITIES` は `Object.freeze({...})` で、export しない。9 つの field は同じ |
| `src/testing/transports-for-tests.ts`、`async-transports-for-tests.ts` | `recordTestTransport`（view）を使う |
| `test/async-orchestrator.test.ts` | 偽の `REAL_GATED` の試験の置き換え（§3） |
| `test/measured-evidence.test.ts` | 偽の `REAL_GATED` の 2 つの試験の置き換え（§3） |
| `test/boundary.test.ts` | r4 §7.4 の更新（§4） |
| `test/stage2b-authority-closure.test.ts`（新規） | T1〜T19（§3）。file を書かない |

`run-permit.ts` は変えていない（R4-C1）。B2 の定数、鍵、gate の判断、Policy、pin した試験、Studio、Candy、B1 の evidence は変えていない。差分の中に `_ENABLED`、`_AUTHORIZED`、`_AVAILABLE`、`TRUSTED_*_KEYS` の代入の行はない（`git diff 8c809e2 | grep` の結果は 0 行）。

## 2. authority の設計の変更

| 前 | 後 |
|---|---|
| `recordTransportAuthority(obj, 'REAL_GATED')` で、どの object にも `REAL_GATED` を付けられた（3 つの試験が実際に付けていた） | `REAL_GATED` と `REAL_WITH_TEST_ADAPTER` は、2 つの transport の class の private field になった。付ける関数はない。`REAL_GATED` の instance を作れるのは `fromExecutionDecision` だけで、この範囲では必ず拒否する |
| `instanceof` で本物の class を判定する箇所があった（`Object.create` が通り、getter が `TypeError` を投げた） | `measured-evidence.ts` は brand の検査になり、prototype の look-alike は「transport なし」として fail closed になる（5b） |
| TEST_DOUBLE と本物の class の記録が同じ WeakMap にあった | TEST_DOUBLE だけが `transport-authority.ts` に残る。view は本物の class を先に読むので、TEST_DOUBLE の記録が本物の instance の authority を変えることはない |
| `markProductionOrchestratorCapabilities` で任意の object を PRODUCTION にできた。orchestrator と実行の capability が同じ `ORIGIN` を使っていたので、その object は recovery の permit の条件（`capabilityOrigin === 'PRODUCTION'`）も満たした | PRODUCTION を書く関数はない。本番の orchestrator は module の中の凍結した object の同一性だけで決まる。orchestrator の object は `capabilityOrigin` が `undefined` で、実行の capability の集合は orchestrator として受け付けない |

## 3. 試験の置き換えの表

**HDR-30 V-P の置き換え（前の主張は削除していない。印を付けた object の代わりに、作れる look-alike のすべてと、authority の値に対する純粋な判断の関数で示す）:**

| 前の試験 | 前の主張 | 置き換え | 強さ |
|---|---|---|---|
| `async-orchestrator.test.ts`（旧 163〜169 行） | 偽の `REAL_GATED` の object は backend で `real_transport_not_authorized` | 同じ object（印なし）は同じ段階（TRUSTED_ADAPTER）で `transport_not_authorized`、process の起動 0、audit 空。`recordTestTransport` の後も `TEST_DOUBLE` のままで、二度目は拒否。`backendTransportRule('REAL_GATED') === 'real_transport_not_authorized'`。加えて T9: orchestrator の TEST の object を実行の capability として返すと `execution_capabilities_origin_mismatch`、process 0 | 同等以上。`REAL_GATED` の判断は値として振る舞いで残り、object はそもそも authority を持てない |
| `measured-evidence.test.ts`（旧 77〜83 行） | 偽の `REAL_GATED` では `approved_os_process_adapter` などが missing | look-alike 6 種（本物に見える plain object、TEST_DOUBLE、本物の instance の copy と Proxy、2 つの class の `Object.create`）のどれも `REAL_GATED` でなく、`approved_os_process_adapter`、`process_lifecycle_evidence`、`transport_command_results`、`process_ownership_confirmed`、`durable_ownership_journal` が missing。`Object.create` は例外を投げない（5b） | より強い（入力が 1 種から 6 種、要件が 3 つから 5 つ） |
| `measured-evidence.test.ts`（旧 108〜123 行） | 偽の `REAL_GATED` は ELIGIBLE がなければ `unverified` | `smokeEvidenceClassFor('REAL_GATED', m)` は `undefined`、偽の ELIGIBLE、そのコピーで `unverified`。look-alike は `unverified`（TEST_DOUBLE は `synthetic`）で、measured の主張を付けても変わらない。`Object.create` と Proxy は、5c を延期したため `observeSmokeRun` で `TypeError` になることを記録した（evidence は作られない。§7） | 同等以上 |

**新しい `stage2b-authority-closure.test.ts`:**

| ID | 内容 |
|---|---|
| T1 / T18 | 3 つの authority の module の export の関数の集合が固定されている。`recordTransportAuthority`、`markProductionOrchestratorCapabilities`、`PRODUCTION_CAPABILITIES` が export されていない。登録の関数をどれ使っても TEST_DOUBLE か TEST にしかならない。package の entry から登録と view の関数に届かない |
| T2 / T16 | look-alike 10 種（copy、Proxy、`Object.create`、prototype を偽る Proxy、`Object.create(instance)`）のどれも `REAL_GATED`、`REAL_WITH_TEST_ADAPTER` を持たない。本物の instance は `REAL_WITH_TEST_ADAPTER` のまま |
| T3 / T15 | 本物の class の object（instance、prototype の look-alike、prototype を偽る Proxy）は `transport_is_real_class`。検査なしの記録を本物の instance に付けても、authority は変わらない |
| T4 | TEST_DOUBLE は一度だけ記録され、変わらない。backend は受け、evidence は `synthetic` |
| T5 / T17 | `fromExecutionDecision` は adapter と decision の組み合わせ 6 つで拒否。同期の本番の構築は `sync_transport_retired`。`productionExecutionCapabilities` の 5 つの rule。run の permit は出ない。`REAL_GATED` の値は backend で拒否され、measured にならない。gated の分岐の 3 つの条件と、委譲の行を静的に確かめる |
| T8 / T10 | orchestrator の capability の copy、`Object.create`、Proxy、手作り、実行の capability の集合は `orchestrator_capabilities_not_issued`。発行済みの TEST の集合は capability の検査を通る |
| T9 / T19 | orchestrator の object の `capabilityOrigin` は `undefined`。実行の集合は orchestrator ではない。recovery の permit は 5 種の入力のどれでも出ない。`run-permit.ts` の検査の行は変わっていない |
| T11 | `PRODUCTION_CAPABILITIES` は凍結した非公開の object。`return 'PRODUCTION'` は一か所で、同一性の比較。`orchestratorOrigin` は wiring より前にあり、wiring に test の参照がない |
| T6 / T7 | 上の置き換え（`async-orchestrator.test.ts`、`measured-evidence.test.ts`） |
| T12〜T14 | pin した 2 つの試験（変更なし、pass）と、`check.test.mjs` の hash の検査（pass） |

## 4. boundary の規則の変更（r4 §7.4。すべて `test/boundary.test.ts`）

| 場所 | 種類 | 内容 |
|---|---|---|
| 「B2 readiness / pre-smoke」試験の `recordTransportAuthority` / `recordTestProcessAdapter` の file の規則 | 置き換え | `recordTransportAuthority` はどの src にもない。`recordTestProcessAdapter(` は `transport-authority.ts` と `src/testing/` だけ（前は 2 つの transport の file も許していた。今は呼ばないので狭めた）。`recordTestTransportEntry(` は `transport-authority.ts` と view だけ。`recordTestTransport(` は view と `src/testing/` だけ。`this.#authority =` は 2 つの transport の file だけ |
| 同じ試験の hidden の一覧 | 追加 | `recordTestTransport`、`recordTestTransportEntry`、`testTransportAuthorityOf`（前の項目は残した） |
| 「synchronous production path is retired」試験 | 置き換え（より強い） | `process-transport.ts` に `'REAL_GATED'` という文字列がない（前は `recordTransportAuthority(t, 'REAL_GATED')` がないことだけ） |
| 「issuing and marking capabilities」試験の users の表 | 削除 | `markProductionOrchestratorCapabilities` の項目（関数がなくなった） |
| 同じ試験 | 追加 | どの src にも `markProductionOrchestratorCapabilities` がない。`PRODUCTION_CAPABILITIES` は export されず、`Object.freeze({` で作られる。`return 'PRODUCTION';` は一つで、`if (caps === PRODUCTION_CAPABILITIES) return 'PRODUCTION';`。`const origin = orchestratorOrigin(caps);`。`EXECUTION_ORIGIN.set(` は一つで `'TEST'`。PRODUCTION を記録する `.set(` / `.add(` がない。view の import は 3 つだけで、index の specifier に `transport-authority` がない |

r4 §7.4 からの違いは一つ: §7.4 は `backendTransportRule` を hidden の一覧に入れるとしていたが、入れていない（§7 の逸脱 D1）。ほかの既存の規則（`new WeakSet<object>()` の数、smoke の measured の行、async-binding 203 行、run-permit の正規表現、wiring の token、到達の規則）は変えていない。

## 5. 試験の結果

**環境:** macOS（darwin）、zsh、Node.js v26.8.1。`limactl` は PATH にない（`command -v limactl` の終了 code 1）。B1 の試験は stub の `limactl` と loopback だけを使う（前の作業と同じ）。

| command | 基準（`8c809e2`） | 後（`c43fbbd`） |
|---|---|---|
| `npm run typecheck` | 0 | 0 |
| `npm test` | 0（node 976 / 976、Studio vitest 371 / 371、candidate-generator 55 / 55） | 0（node **984** / 984、371 / 371、55 / 55。増えた 8 は closure の試験） |
| `node tools/prep/check.mjs` | 0（`PREP_STATIC_OK checks=95`） | 0（同じ） |
| `node --test tools/prep/check.test.mjs` | 0（136 / 136） | 0（136 / 136） |
| `node --test tools/b2-entry/test/` | 0（155 / 155） | 0（155 / 155） |
| `npm run test:b1` | 0（109、pass 107、skip 2） | 0（同じ） |
| `git diff --check` | — | 0 |

## 6. mutation の結果

対象の試験: `stage2b-authority-closure`、`boundary`、`measured-evidence`、`async-orchestrator`、`public-api-closure`。mutation は一つずつ src に入れ、試験の後に `/tmp` の控えから戻した。戻した後の `src/*.ts` の SHA-256 は、mutation の前とすべて一致した。

| ID | mutation | 結果 | 検出した試験（一部） |
|---|---|---|---|
| M1 | TEST_DOUBLE の記録が `REAL_GATED` を書く | 検出 | T1 / T18、WP4 trusted boundary、measured の look-alike、smoke |
| M2 | `recordTestTransport` の本物の class の排他を外す | 検出 | T3 / T15 |
| M3 | `authorityOf` を `instanceof` に変える | 検出 | T2 / T16、measured の look-alike、smoke |
| M4 | gated の分岐から `REAL_EXECUTION_ENABLED` を外す | 検出 | T5 / T17（静的） |
| M5 | `orchestratorOrigin` が実行の origin を読む | 検出 | async の happy path、WP4 trusted boundary、WP8 の拒否 ほか |
| M6 | `PRODUCTION_CAPABILITIES` を export する | 検出 | boundary、T1 / T18、T11 |
| M7 | view が TEST の記録を先に読む | 検出 | T3 / T15 |
| M8（改めた形） | measured-evidence の brand の検査を `instanceof` に戻す | 検出 | measured の look-alike（`TypeError`） |
| M9（追加） | `backendTransportRule` から `REAL_GATED` の拒否を外す | 検出 | T5 / T17、WP4 trusted boundary |
| M10（追加） | `capabilityOrigin` が TEST の orchestrator も読む | 検出 | T9 / T19、T1 / T18、WP4 trusted boundary |

10 件すべて検出した。

## 7. 予定との違いと限界

| ID | 内容 | 理由と影響 |
|---|---|---|
| D1 | `backendTransportRule` を view ではなく `lima-backend.ts` に置いた。そのため `index.ts` 57 行の `export *` で公開される | B2 の定数 `LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED` は `lima-backend.ts` にある。view がそれを import すると `lima-backend ↔ view` の循環になり、定数を移すと B2 の定数の変更になる。関数は authority の値から rule を返すだけで、何にも印を付けない。boundary の hidden の一覧には入れていない |
| D2 | `smokeEvidenceClassFor` は `index.ts` 127 行の `export *` で公開される | r4 N-P2-5 のとおり。権限を持たない純粋な写像 |
| D3 | `recordTestProcessAdapter(` を許す file から、2 つの transport の file を外した | どちらも呼ばなくなった。規則は狭くなっただけ |
| L1 | 5c を延期したので、`Object.create` の look-alike と本物の instance の Proxy は、`observeSmokeRun`（`smoke-one-vm.ts` の `instanceof` の箇所）で `TypeError` を投げる。`lima-backend.ts` 467、527 行、`async-execution-orchestrator.ts` 196、230 行も同じ形 | evidence が作られる前の例外で、measured にも synthetic にもならない。試験で現状を記録した（`assert.throws`）。5c を実装するときに、この試験を変える |
| L2 | `REAL_GATED` の状態は作れないので、gated の transport の `#executionPermitted` の条件は静的な検査（T5）で確かめる | V-P で、判断の関数は振る舞いで試せるようになった。transport の中の条件は文字列の検査に残る |
| L3 | 同じ process の任意の code（loader、prototype の書き換え、src の編集）は防げない | r3 の HDR-18 のまま |

## 8. 自己 review（敵対的）

| # | 観点 | 結果 |
|---|---|---|
| 1 | 任意の `REAL_GATED` の偽造 | 不可。付ける関数はなく（T1 / T18、boundary）、private field は constructor でしか付かない。`fromExecutionDecision` は拒否する（T5） |
| 2 | TEST_DOUBLE の昇格 | 不可。TEST_DOUBLE の記録は `'TEST_DOUBLE'` だけを書き、view は本物の class を先に読む（T3、T4、M1、M7） |
| 3 | prototype と Proxy | brand の検査で authority を得ない（T2、T16）。登録は拒否する（T15）。measured-evidence は fail closed（5b）。smoke と backend の `instanceof` の箇所は L1 |
| 4 | orchestrator と実行の capability の取り違え | 記録が分かれた（T8〜T10、M5、M10）。async の試験で T9 を通しで確かめた |
| 5 | recovery の permit の悪用 | orchestrator の object は `capabilityOrigin` が `undefined`。PRODUCTION を書く関数はない（T19）。`run-permit.ts` は不変 |
| 6 | B2 の gate の迂回 | 定数、鍵、gate、`PrivateRunRegistry.open` は不変。pin した refusal の試験、`execution-orchestrator`、`smoke-one-vm`、`async-orchestrator` の B2 の試験は pass |
| 7 | 予期しない公開 | 増えた公開 export は `backendTransportRule` と `smokeEvidenceClassFor` の 2 つだけ（D1、D2）。view と登録の関数は index から届かない（T1、boundary）。index の export の総数は 223 |
| 8 | 新しい循環 | import graph の再計算で、循環は既存の `runtime-validation-entry ↔ runtime-validation-acceptance` だけ。package の entry から届く module は 45（view が増えた分）。隔離 module、factory、`host-clock-source`、RV の entry と readiness、`candidate-handoff`、testing には届かない |
| 9 | 試験の網羅の後退 | 消した主張はない。3 つの試験は入力を増やして置き換え、boundary の規則は同等か強くした。node の試験は 976 から 984 |
| 10 | 実行の可能性 | 新しい実行の経路はない。transport の `run` の許可の条件は前と同じかより狭い。process、Lima、VM、network、guest、workload は実行していない |

未解決の P0 / P1 の安全性の後退はない。

## 9. 残る所見（WP6-1a の範囲の外）

| ID | 重さ | 内容 |
|---|---|---|
| N-P1-3 | P1 | `recordApprovedConfigWriter` で任意の object を APPROVED にできる。WP6-1b の範囲で、未承認 |
| HDR-31 | P0（実行） | registry の置き場所と closed layout の矛盾（r4 §2.2） |
| N-P1-4〜N-P1-9 | P1 | r4 §3.3 のまま（WP6-4、WP6-5R、HDR-28、WP6-1b） |
| N-P2-1 | P2 | L1（5c の延期） |
| N-P2-2 | P2 | 引数なしの `createNodeProcessPrimitive()`（HDR-32） |
| 実行に対する P0 | P0 | r4 §3.2、§10 のまま。実行は NO-GO |

## 10. 推奨

- **WP6-1a: GO（Human の review の後に閉じる）。** 承認された範囲の変更だけで、全部の試験と 10 件の mutation が通り、Policy、pin、B2 の定数は不変。review してほしい点は D1（`backendTransportRule` の公開）と L1（5c の延期による `TypeError` の記録）。
- **WP6-1b 以降: NO-GO（未承認）。** 始めていない。
- **実行: NO-GO。** HD-0001 は実行を許可していない。鍵は空で、実行の定数は false のまま。
