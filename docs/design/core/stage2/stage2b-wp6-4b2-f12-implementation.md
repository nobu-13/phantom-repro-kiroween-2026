# Stage 2B WP6-4B2 F-64B-12 実装報告（HD-0016、TEST-only、No-effect Closure）

- 状態: 実装済み・検証済み。独立監査待ち。F-64B-12 を CLOSED にはしていない。
- 実行: NO-GO のまま。Lima・VM・guest・network・実 OS process は NOT_RUN。
- 行っていないこと: F-64B-14、β1・β2、production lease・transport・authority、Policy・flag・key・adapter の変更、production private root への access、merge、PR、force push。HD-0017 は DRAFT のままで、Architecture と Policy を承認済みとして扱っていない。
- 結果の区分: 「synthetic」は注入した in-memory の fake と一時 directory での実行、「static」は source の文字列の検査、「NOT_RUN」は実行していないもの。**VERIFIED BY SOURCE** は source の読み、**NOT_TESTED** は未実行。synthetic の結果は production の Evidence ではない。

## 1. Commit

| 区分 | Commit |
| --- | --- |
| Audited Baseline | `c8d1a63793f1a5894c394094adef94c1e2334dd5`（開始時に HEAD と一致を確認） |
| Human Decision | `b702cdfd7107e6f5c7e07d9911b172c36b7fe44c`（HD-0016 の記録だけ。指示と確認の 2 つの承認文を改変せずに記録。SHA-256 `973d85a99fad34a4d4171786ab49f048e2d542bdc5ed1fac9c9a32260ed2ceb4`） |
| Implementation + Test | `4ce29aa51619e0b757f4ee50fc9c262cde870e14`（親 `b702cdf`、差分は driver と driver の test だけ） |
| Evidence | 本文書の commit |
| Branch | `review/stage2b-wp6-4b1` |

- 実装の commit の blob の SHA-256（mutation と回帰の入力と同じ）: driver `8415f5df2af071ee42a86bac3c0c3a95f16c1ac1d35f2b3353feffc685fec832`、test `311aa696628f9ce6865f450d107f7ef6e81d4aa1e656f1ec7839f80ab911828b`。
- 手順: HD-0016 の記録と実装の commit は、file の作成・読み直し・SHA-256・git の状態の確認・commit・commit の検証を順に行った。**本文書では手順の誤りがあった**: 本文の書き込みと、付録（mutation の定義と実行器）の追記を、同じ並列の呼び出しで出した（HD-0016 の「すべてのファイル操作とCommitは逐次実施する」に反する）。commit の前に確かめた: 付録 A・B の code block は `/tmp/wp64/f12/defs.mjs`・`run.mjs` と完全に一致し（文字列の比較）、本文の §1〜§8 と付録の見出しは 1 つずつある。commit はこの確認の後に、単独で行った。

## 2. 差分

| File | 行（`git diff --numstat c8d1a63`） |
| --- | --- |
| `packages/runner-controller/src/runtime-validation-phase-b-driver.ts` | +31 / -1 |
| `packages/runner-controller/test/stage2b-phase-b-driver.test.ts` | +182 / -1（ledger の import の 1 行） |
| `docs/design/core/stage2/decisions/HD-0016.md` | 新規 |
| 本文書 | 新規 |

Source の変更（`closePhaseBForTests` と新しい helper `closeWithoutVmEffect`）:

```diff
+function closeWithoutVmEffect(d: DriverState): DriverStepResult {
+  const v = leaseView(d.lease);
+  const seen = rvTransportObservations(d.gate);
+  const ledger = ledgerView(d.ledger);
+  const rule =
+    v?.state !== 'CLEANUP_ONLY' ? 'no_effect_close_lease_not_cleanup_only'                                   // C1
+    : v.cleanupTarget !== undefined || d.createdReceipt !== undefined ? 'no_effect_close_vm_creation_permitted'  // C2, C8
+    : seen === undefined || seen.some((o) => o.result === 'UNCONFIRMED') ? 'no_effect_close_unconfirmed'     // C5
+    : seen.some((o) => o.op === 'create' || o.op === 'start' || o.op === 'delete') ? 'no_effect_close_vm_effect_observed'  // C7
+    : ledger === undefined ? 'no_effect_close_ledger_not_opened'                                              // C4（ledger が開かれている）
+    : ledger.resources.length > 0 || ledger.outstanding.length > 0 ? 'no_effect_close_ledger_not_empty'     // C4
+    : ledger.state !== 'preflight' && ledger.state !== 'materializing' && ledger.state !== 'ready' ? 'no_effect_close_ledger_state'  // C6
+    : undefined;
+  if (rule !== undefined || ledger === undefined) return no('RUN_CLOSED', rule ?? 'no_effect_close_ledger_not_opened');
+  const p11 = permit(d, 'RUN_CLOSED', undefined);                                                           // C3 は lease が確かめる
+  if (isResult(p11)) return p11;
+  if (!transition(d, ledger.state, 'cancelling', 'CANCEL_REQUESTED') || !transition(d, 'cancelling', 'cancelled', 'CANCEL_DONE')
+    || !transition(d, 'cancelled', 'cleaning', 'CLEANUP_START') || !transition(d, 'cleaning', 'cleaned', 'CLEANUP_VERIFIED'))
+    return ledgerRefused(d, p11, 'RUN_CLOSED', 'ledger_no_effect_close_refused');
+  return finish(d, p11, 'RUN_CLOSED', 'SUCCEEDED');
+}
 …
-    if (d.deletedReceipt === undefined || ledgerView(d.ledger)?.outstanding.length !== 0) return no('RUN_CLOSED', 'deletion_not_verified');
+    if (d.deletedReceipt === undefined) return closeWithoutVmEffect(d);
+    if (ledgerView(d.ledger)?.outstanding.length !== 0) return no('RUN_CLOSED', 'deletion_not_verified');
```

- コードの注記は各条件の番号を示すために本文書で足したもので、source の行には含まれない（source の comment は関数の前にまとめてある）。
- 新しい export、authority、import はない（`leaseView`、`rvTransportObservations`、`ledgerView`、`permit`、`transition`、`ledgerRefused`、`finish` は driver に既にあった）。driver の export は 7 のまま。
- `|| ledger === undefined` は TypeScript の型の絞り込みのためで、`rule === undefined` なら `ledger` は必ず定義されている（到達しない分岐、fail closed の値を返す）。
- 設計（`stage2b-wp6-4b2-f12-hdb-review.md` §2.4）との違いはない。設計の T-F12-5 の期待（`deletion_not_verified`）は、C1 が先に判定されるため `no_effect_close_lease_not_cleanup_only` になった（§3）。既存の試験は S11 の拒否の rule の名前を照合していない（`ok: false` だけ）ので、互換の影響はない（VERIFIED BY SOURCE: `grep closePhaseBForTests test/*.ts`）。

## 3. C1〜C8 の Test Evidence（実測、synthetic）

修正の前（同じ test の file、driver は `c8d1a63` の版 `f6efbd7a…143c`）: driver の test 59 件のうち 41 件 PASS、T-F12-1〜T-F12-15 の 18 件が FAIL。すべての S11 が `deletion_not_verified` で拒否された（F-64B-12 の再現）。

修正の後: 59 / 59 PASS。

| Test | 状況 | 確かめる条件 | 修正後の実測 |
| --- | --- | --- | --- |
| T-F12-1 | S6 の失敗（別の image の writer） | 正の経路 | SUCCEEDED、lease CLOSED、ledger `cleaned`、outstanding 0、資源 0、VM の command 0 |
| T-F12-2 | S7 の permit の拒否 | 正の経路 | 同上 |
| T-F12-3 | Gate 1 の拒否 | 正の経路 | 同上 |
| T-F12-4 | `not_published` | 正の経路 | 同上 |
| T-F12-5 | S7 SUCCEEDED の後、S10 の前の S11 | C1 | `no_effect_close_lease_not_cleanup_only`、ledger 不変。その後の S10 → S11 は既存の経路で SUCCEEDED |
| T-F12-6 | create が UNKNOWN（cleanup target あり） | C2 | `no_effect_close_vm_creation_permitted`、ledger 不変 |
| T-F12-7 | S4 の listing の timeout（UNCONFIRMED） | C5 | `no_effect_close_unconfirmed`、ledger 不変 |
| T-F12-8 | 何も失敗していない EXECUTION の lease | C1 | `no_effect_close_lease_not_cleanup_only`、EXECUTION のまま |
| T-F12-9 | S7 の ledger の失敗の後の RECOVERY_REQUIRED | C1 | `no_effect_close_lease_not_cleanup_only`、RECOVERY_REQUIRED のまま |
| T-F12-10 | test が store に直接書いた不整合（cleanup target のない RESOURCE_INTENT） | C4 | `no_effect_close_ledger_not_empty`、ledger 不変 |
| T-F12-11（4 件） | close の 4 つの遷移の書き込みの失敗（`"to":"cancelling"`／`"cancelled"`／`"cleaning"`／`"cleaned"`） | 途中の失敗 | `ledger_no_effect_close_refused`、RECOVERY_REQUIRED、`recovery = 'RUN_CLOSED_failed'`（permit を FAILED で完了）、ledger は `cleaned` でない、二度目の close も拒否 |
| T-F12-12 | 二重の close | 二重の close、crash の境界 | 二度目は `no_effect_close_lease_not_cleanup_only` で ledger 不変、lease CLOSED のまま。永続化された ledger の text を replay すると `cleaned`・outstanding 0。CLOSED の lease で driver の begin は拒否 |
| T-F12-13 | close の実行中の S7・S10・S11 | 並行の呼び出し | 3 つとも `driver_busy`、close は SUCCEEDED |
| T-F12-14 | S4 の失敗（version の不一致、ledger が空） | C4（ledger が開かれていない） | `no_effect_close_ledger_not_opened`、ledger は空のまま |
| T-F12-15 | static | 順序 | C1 → C2/C8 → C5 → C7 → ledger not opened → C4 → C6 → permit → 4 つの遷移 → ledgerRefused → finish |

- C3（pending の permit）: `RUN_CLOSED` の要求の中で lease が `permits_outstanding` を確かめる（VERIFIED BY SOURCE: `requestLeaseStep`）。driver の `serial` のため、driver の経路で pending の permit がある状態に S11 は届かない（T-F12-13 の `driver_busy`）。C3 だけを動的に拒否させる試験はない（NOT_TESTED）。
- C7（VM の effect の観測）: 単独で拒否する状態に、driver の経路では届かない（§4 の M-F12-4 の等価の根拠）。動的な試験はない。
- C8（S7 の receipt）: C2 と同じ分岐。S7 の receipt があれば cleanup target もある（S7 の permit を出すときに記録される）。C8 だけを動的に拒否させる試験はない（NOT_TESTED）。
- registry の lock の消失と clock の逆行: `requestLeaseStep` の既存の規則（lock の消失は RECOVERY_REQUIRED、clock の逆行は違反）。lease の既存の試験（LT・LM の系列）で固定されている（VERIFIED BY PREVIOUS TEST EVIDENCE）。driver の S11 の試験としては作っていない（NOT_TESTED）。
- crash の後: lease と driver の状態は memory にしかないので、crash の後の S11 はない。T-F12-12 は永続化された ledger が `cleaned` に replay できることを確かめた。crash そのものは試験していない（NOT_TESTED）。

## 4. Mutation Matrix

### 方法と復元の検査

- 実行器と定義は repository の外（`/tmp/wp64/f12/run.mjs`、`/tmp/wp64/f12/defs.mjs`）にあるので、付録 A・B にそのまま載せた。
- 手順は HD-0014 と同じ。9 file の SHA-256 を前後で baseline と比べ、違えば止まる。
- 結果: 59 / 59 が `restored=true`。実行の後の 9 file は baseline と完全に一致した（`final.sha.json` と `baseline.sha.json` が同一）。
- driver と test は commit した blob と同じ SHA-256。driver 以外の 8 file は `git diff --quiet HEAD` で HEAD と同一。
- 実行の直後の 1 回目の確認で、Sandbox が古い file の状態を返し、driver の SHA-256 の不一致と `final.sha.json` の不在が表示された（F-64B-8 の再発）。10 秒待って読み直すと、driver は実行の前の値と一致し、`final.sha.json` も存在した。記録は 2 回目の読みによる。

| File | Baseline の SHA-256（前後で一致） |
| --- | --- |
| `src/runtime-validation-lease.ts` | `6a2ea901293a858fe57bd1ceaf28fc362662f65d271fa789f4c098eee1874e3b` |
| `src/runtime-validation-entry.ts` | `2c87e4b1faee1091f141e2527835215d0334398055c7aaa45c34998372df64b2` |
| `src/runtime-validation-readiness.ts` | `4df06ec8a745712dbe332e2932497f60e2851d7c31cd1e9014f4669722a821fe` |
| `src/runtime-validation-host-binding.ts` | `701696c5f8ec69baa404db9526bcc75dc27f915f5659ceeb3918e0a8561eb27d` |
| `src/runtime-validation-rv-transport.ts` | `ecdfc2aeabc8e54ea0812b8065f4e27dd7f2a9fa468a0649df809054ecd26fbb` |
| `src/runtime-validation-config-writer.ts` | `8c99982d02e0c1c68955f9def471b560a3886b044c23ecb8048c9ebd97c10bb8` |
| `src/runtime-validation-phase-b-driver.ts` | `8415f5df2af071ee42a86bac3c0c3a95f16c1ac1d35f2b3353feffc685fec832` |
| `src/testing/rv-transport-for-tests.ts` | `1e05a1d80bdacef73ac6cbfc68e9b81e9f89b3f5df63c9426cd5376bd5fd71b4` |
| `src/lima-backend.ts` | `5e71a140fceb36757c41d1a4a6bed4abdf7a1a15ad7cbc39b01e71cb147eb92c` |

### F-64B-12 の mutation（14 件、計画のとおり）

| ID | 種類 | 変更 | 検出した test（実測） | 判定 |
| --- | --- | --- | --- | --- |
| M-F12-1 | 単独 | C1 を外す | T-F12-8（EXECUTION の lease が閉じた: 実測 SUCCEEDED）、T-F12-5・T-F12-9・T-F12-12（次の条件の rule に変わった） | DETECTED（動的） |
| M-F12-2 | 単独 | C2 を外す（C8 は残す） | T-F12-6: rule が `no_effect_close_unconfirmed` に変わった（C5 が拒否。閉じない） | DETECTED（動的）。C2 に届き、外したことで結果が変わった。安全の結果（閉じない）は C5 が保った |
| M-F12-3 | 単独 | C5 を外す | T-F12-7: rule が `no_effect_close_ledger_not_opened` に変わった（閉じない） | DETECTED（動的）。安全の結果は ledger が開かれていないことの拒否が保った |
| M-F12-4 | 単独 | C7 を外す | なし（全 PASS） | **EQUIVALENT**（下の根拠） |
| M-F12-4+2+8 | 複合 | C7・C2・C8 を外す | T-F12-6: rule が `no_effect_close_unconfirmed`（C5 が拒否） | C2・C8 の除去として DETECTED（動的）。**C7 には届かなかった**（C5 が先に拒否）。C7 の到達の確認は未達（§6） |
| M-F12-5 | 単独 | C4 を外す | T-F12-10: rule が `no_effect_close_ledger_state`（C6 が拒否。閉じない） | DETECTED（動的）。安全の結果は C6 が保った |
| M-F12-5+2 | 複合 | C4・C2 を外す | T-F12-6（C5）、T-F12-10（C6） | DETECTED（動的） |
| M-F12-6 | 単独 | C6 に `starting` を加える | なし（全 PASS） | **EQUIVALENT**（下の根拠） |
| M-F12-6+5+2 | 複合 | C6 を広げ、C4・C2 を外す | T-F12-10: rule が `ledger_no_effect_close_refused`（C6 を通り、`cleaning → cleaned` を ledger の `checkAppend` が `cleaned_with_outstanding_resource` で拒否 → RECOVERY_REQUIRED） | DETECTED（動的）。C6 に届いて通り、ledger の規則が CLOSED を止めた |
| M-F12-7 | 単独 | ledger の失敗を CLEANUP_ONLY にし、permit を残す | T-F12-11 の 4 件（実測 CLEANUP_ONLY）、T-F12-15 | DETECTED（動的） |
| M-F12-8 | 単独 | ledger の失敗で permit を完了しない | T-F12-11 の 4 件（`recovery` が `ledger_no_effect_close_refused`）、T-F12-15 | DETECTED（動的） |
| M-F12-9 | 単独 | 遷移を `cleaning → cleaned` だけにする | T-F12-1〜T-F12-4、T-F12-12、T-F12-13（`ledger_no_effect_close_refused`: ledger が `transition_from_mismatch` で拒否）、T-F12-15 | DETECTED（動的） |
| M-F12-10 | 単独 | permit を ledger の後に移す（ledger の失敗は単純な拒否） | T-F12-11 の 4 件（実測 CLEANUP_ONLY）、T-F12-15 | DETECTED（動的）。設計では static のみの見込みだったが、ledger の失敗の経路で動的にも検出された |
| M-F12-11 | 単独 | ledger が開かれていないときの拒否を外す | T-F12-14（`TypeError: Cannot read properties of undefined`）、T-F12-15 | DETECTED（動的） |

**等価の根拠（制御の流れ）:**

- **M-F12-4（C7）:** C7 が唯一の拒否になるには、VM の effect の command が観測され、かつ C1・C2・C8・C5 が通る状態が要る。driver の到達できる状態では、そうはならない。
  - `create` は VM_CREATED の permit の slot を要る。gate は slot を消費できなければ command を通さない（`run` の `no_step_permit`・`consumeLeaseEffect`）。VM_CREATED の permit を出すと、lease は `cleanupTarget` を記録する（`requestLeaseStep`）。つまり C2 が拒否する。
  - `start` は VM_VERIFIED の permit を要り、それは S7 の receipt を要る（`EXECUTION_PREDECESSOR`）。S7 の receipt は C8（`createdReceipt`）か C2 に痕跡を残す。TEST の driver は S8 を要求しない。
  - `delete` は VM_DELETED の permit を要る。cleanup target がなければ lease が `no_cleanup_target` で拒否する。
  - C7 は、この推論の前提（gate と lease の規則）が将来変わった場合の多重の防御として残す。
- **M-F12-6（C6 に `starting`）:** `starting` の ledger は、S7 の TRANSITION（`ready → starting`）を書いた run だけ。
  - HD-0014 の後、この TRANSITION は S7 の permit の後でだけ書かれ、cleanup target がある（C2 が拒否）。
  - TRANSITION の後で RESOURCE_INTENT が書けなかった run は、lease が RECOVERY_REQUIRED（C1 が拒否、HD-0014 の T-B0-3）。
  - test が store に直接書いた不整合（T-F12-10）は、資源があるので C4 が拒否する。
  - C6 の効果は、C4・C2 を外した複合（M-F12-6+5+2）で確かめた。そこでは ledger の `checkAppend` が最後に止める。

### 既存の mutation の再実行（45 件）

- HD-0014 の 45 件の結果と比べた。T-F12 以外の test について、失敗した test の集合が 45 件すべてで同一だった（差 0）。そのため判定も HD-0014 と同じ。
- T-F12 の試験が加わり、一部の mutation（probe、M-B0-1〜M-B0-4、M-B0-8、M-G3a0、M-G3a+、M-G3c+）で T-F12 の試験も失敗した。判定は変わらない。

### 集計（実際の ID 59 件から数えた）

| 区分 | 件数 | 内訳 |
| --- | --- | --- |
| DETECTED（動的） | 40 | 既存 29、F-64B-12 の 11（M-F12-1〜M-F12-3、M-F12-5、M-F12-5+2、M-F12-6+5+2、M-F12-7〜M-F12-11） |
| DETECTED（動的）だが対象の条件に届かず | 1 | M-F12-4+2+8（C2・C8 の除去として検出、C7 は未達） |
| DETECTED（static のみ） | 5 | 既存（M-G2a、M-a1〜M-a4） |
| EQUIVALENT | 7 | 既存 5、M-F12-4、M-F12-6 |
| SURVIVED | 1 | 既存（M-G2a+、Gate 2 について動的） |
| PROBE | 5 | 既存 |
| NOT_EXECUTED | 0 | — |

## 5. Regression（実装の commit の直前、`/tmp/wp64/regress.sh f12reg`）

| Command | 終了コード | 結果（実測） |
| --- | --- | --- |
| `npm run typecheck` | 0 | OK（lint と build の script はない） |
| `npm test` | 0 | 1150 PASS / 0 FAIL / 0 SKIP、vitest 371 / 371、candidate-generator 55 / 55 |
| Stage 2B + boundary | 0 | 319 PASS |
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95; product=NOT_RUN; IDE=NOT_RUN` |
| `node --test tools/prep/check.test.mjs` | 0 | 136 PASS |
| `node --test tools/b2-entry/test/` | 0 | 155 PASS |
| `npm run test:b1` | 0 | 109 件（107 PASS、2 SKIP: Sandbox が socket の待ち受けを拒否する。baseline と同じ） |
| `git diff --check` | 0 | 問題なし |

- 新しい FAIL はない。SKIP の 2 件は baseline と同じ。今回は vitest の flaky（F-64-1）は起きなかった。
- `npm test` は HD-0014 の 1132 件から 18 件増えた（T-F12 の 15 項目、T-F12-11 は 4 件）。
- 実装の前に、test を追加した状態の typecheck が 1 回失敗した（T-F12-15 の `assert.ok` の message の型）。test の側を直してから測った。
- 環境: macOS（darwin）、zsh、Node.js v26.8.1、Kiro の Sandbox の中（外への network は拒否される）。

## 6. 未解決の指摘

| ID | 状態 | 内容 |
| --- | --- | --- |
| F-64B-12 | **修正済み（TEST の driver）** | `4ce29aa`。ledger が空の run（S4 の前に止まった run）は対象の外で、閉じられないまま（T-F12-14）。registry の回収の範囲 |
| F-64B-14 | 未解決（OPEN） | S6 で公開した構成の file は、effect のない close でも残る（今の正常系の close と同じ）。HD-0016 で実装を禁止 |
| F-64B-15（新規） | 情報 | C3・C7・C8 を単独で動的に拒否させる試験はない。C7 の到達の確認の複合（M-F12-4+2+8）は C5 が先に拒否し、C7 に届かなかった。C7 に届かせるには C5・C4 も外す複合が要るが、HD-0016 の計画の外なので実行していない（NOT_EXECUTED） |
| F-64B-13 | 情報（変更なし） | `completeLeaseStep(FAILED)` の拒否を動的に起こす試験はない |
| F-64B-8 | 再発（手順） | §4 のとおり。読み直して記録した |
| F-64-1 | 継続監視 | 今回は起きなかった |
| N-B7〜N-B9、F-64B-10、β1・β2 の前提 | 変更なし | 設計書のとおり |

- 完了だけが拒否された場合に ledger `cleaned` と lease RECOVERY_REQUIRED が食い違う形は、既存の正常系の close と同じ（設計書 §2.3、受容。安全側）。

## 7. Authority Boundary

| 確認 | 結果（実測） |
| --- | --- |
| 変更した file | `git diff --name-only c8d1a63` が HD-0016、driver、driver の test だけ（本文書の前） |
| Policy | SHA-256 `24366323…701755`、`c8d1a63` と同一 |
| pin 済みの試験、boundary | `stage2b-entry-admission.test.ts`、`stage2b-refusal-boundary.test.ts`、`boundary.test.ts` が同一 |
| production flag | `graph.mjs` の HEAD と作業木の flag の一覧が同一（11 件） |
| export | driver 7、package の entry 236（変更なし） |
| 他の src | driver 以外の `packages/runner-controller/src` が `c8d1a63` と同一 |
| import graph | index の closure 45、循環は既存の 2 つ |

## 8. F-64B-12 CLOSED の推奨

| 対象 | 推奨 |
| --- | --- |
| F-64B-12（TEST の driver） | **GO を推奨**（独立監査で本文書と commit の差分を確かめた後）。条件: F-64B-14 と F-64B-15、ledger が空の run を開いたまま受け入れること |
| HD-0017〜HD-0021（Architecture、Policy、β1・β2、有効化、実行） | DRAFT のまま。β1・β2、Production Authority、Production Execution は **NO-GO** |

- F-64B-12 を CLOSED にはしていない。最終の判断は独立監査が行う。

## 付録 A. Mutation の定義（`/tmp/wp64/f12/defs.mjs`、そのまま）

- SHA-256: `55c8e7451700d0402b6508a6b6c3ed4dc05663d023e2f1c5934351c04080db8e`

```js
// HD-0010 mutation definitions. Each entry: kind (single | composite), target gate, list of [file, from, to].
const D = 'src/runtime-validation-phase-b-driver.ts', E = 'src/runtime-validation-entry.ts', HB = 'src/runtime-validation-host-binding.ts';
const G3A = ['pub.vmName !== d.vmName || pub.digest', 'pub.digest'];
const G3B = ['pub.digest !== (d.admission as { vmConfigDigest: string }).vmConfigDigest || readBack', 'readBack'];
const G3C = [".vmConfigDigest || readBack !== pub.digest) return no('VM_CREATED', 'published_config_mismatch');", ".vmConfigDigest) return no('VM_CREATED', 'published_config_mismatch');"];
const G3B1 = ["    ...(pub.digest !== view.vmConfigDigest ? ['published_config_digest_mismatch'] : []),\n", ''];
const G3C0 = [".publishedDigest(pub.path) !== pub.digest ? ['published_config_changed'] : []),", '.publishedDigest(pub.path) !== pub.digest ? [] : []),'];
const S6PATH = ['    const path = `${hb.configDir}/${d.vmName}.yaml`;', '    const path = `${hb.configDir}/prc-eeeeeeeeeeeeeeee.yaml`;'];
const S6REC = ["recorded?.path === path && recorded.vmName === d.vmName ? 'SUCCEEDED'", "recorded?.path === path ? 'SUCCEEDED'"];
const G2 = ["      const vc = checkVmCreationBinding(d.admission, backend, writer);\n      if (vc.length > 0) return no('VM_CREATED', `vm_creation_binding:${vc[0]}`);\n", ''];
const G2H = ["  if (p.configBinding?.digest !== expected.vmConfigDigest) rules.push('backend_config_not_bound_to_host_binding');\n", ''];
const F6CHECK = ["  if (input.image !== hb.imagePath) return fail('image_not_host_binding');\n", ''];
const F6IMAGE = ['image: hb.imagePath,', 'image: input.image,'];
const F6TYPE = [" || typeof input.image !== 'string') return fail('driver_input_invalid');", ") return fail('driver_input_invalid');"];
const F6 = [[D, ...F6CHECK], [D, ...F6IMAGE], [D, ...F6TYPE]];
export const DEFS = {
  'M-G3a': { kind: 'single', gate: 'Gate 3 (a) vmName', changes: [[D, ...G3A]] },
  'M-G3b': { kind: 'single', gate: 'Gate 3 (b) admission digest', changes: [[D, ...G3B]] },
  "M-G3b'": { kind: 'single', gate: 'Gate 1 published_config_digest_mismatch', changes: [[E, ...G3B1]] },
  'M-G3c': { kind: 'single', gate: 'Gate 3 (c) read-back', changes: [[D, ...G3C]] },
  'M-G3c0': { kind: 'single', gate: 'Gate 1 published_config_changed', changes: [[E, ...G3C0]] },
  'M-G2a': { kind: 'single', gate: 'Gate 2 call', changes: [[D, ...G2]] },
  'M-G2h': { kind: 'single', gate: 'Gate 1 backend_config_not_bound_to_host_binding (S4/S7/S10)', changes: [[HB, ...G2H]] },
  'M-F6': { kind: 'single', gate: 'F-64B-6 image binding (full revert)', changes: F6 },
  'M-F6a': { kind: 'single', gate: 'F-64B-6 image binding (check only)', changes: [[D, ...F6CHECK]] },
  'M-G3a0': { kind: 'composite', gate: 'state construction for Gate 3 (a): S6 publishes another VM name', changes: [[D, ...S6PATH], [D, ...S6REC]] },
  'M-G3a+': { kind: 'composite', gate: 'Gate 3 (a) in the constructed state', changes: [[D, ...S6PATH], [D, ...S6REC], [D, ...G3A]] },
  'M-G3b+': { kind: 'composite', gate: 'Gate 3 (b) + Gate 1 digest', changes: [[D, ...G3B], [E, ...G3B1]] },
  "M-F6+G3b": { kind: 'composite', gate: 'Gate 3 (b) on the reopened F-64B-6 path', changes: [...F6, [D, ...G3B]] },
  "M-F6+G3b'": { kind: 'composite', gate: 'reachability of Gate 3 (b) on the reopened path', changes: [...F6, [E, ...G3B1]] },
  "M-F6+G3b+": { kind: 'composite', gate: 'Gate 3 (b) weakened on the reopened path', changes: [...F6, [D, ...G3B], [E, ...G3B1]] },
  'M-G3c+': { kind: 'composite', gate: 'Gate 3 (c) + Gate 1 changed', changes: [[D, ...G3C], [E, ...G3C0]] },
  'M-G2a+': { kind: 'composite', gate: 'Gate 2 + Gate 1 backend digest', changes: [[D, ...G2], [HB, ...G2H]] },
  'M-G2r+': { kind: 'composite', gate: 'reachability of Gate 2 (Gate 1 backend digest + Gate 1 published digest removed)', changes: [[HB, ...G2H], [E, ...G3B1]] },
  'M-G2a++': { kind: 'composite', gate: 'Gate 2 weakened in the constructed state', changes: [[HB, ...G2H], [E, ...G3B1], [D, ...G2]] },
  'M-G2-all': { kind: 'composite', gate: 'all admission-digest rules (Gate 1 x2, Gate 2, Gate 3 b)', changes: [[HB, ...G2H], [E, ...G3B1], [D, ...G2], [D, ...G3B]] },
};

// --- HD-0012: fault-injection probes (force a gate to refuse) and fix mutations ---------------------------------
const PG2 = ["if (vc.length > 0) return no(", "if (true) return no("];
const PG3 = ["if (pub.vmName !== d.vmName ||", "if (true || pub.vmName !== d.vmName ||"];
const PG4 = ["if (!rvTransportLeaseIs(d.gate, d.lease) || !limaBackendTransportIs(backend, d.gate) || !configWriterLeaseIs", "if (true || !rvTransportLeaseIs(d.gate, d.lease) || !limaBackendTransportIs(backend, d.gate) || !configWriterLeaseIs"];
const PG3ONCE = ["if (pub.vmName !== d.vmName ||", "if ((globalThis.f7o ??= new WeakSet()).has(d.lease) === false && !!globalThis.f7o.add(d.lease) || pub.vmName !== d.vmName ||"];
const PG3SECOND = ["if (pub.vmName !== d.vmName ||", "if ((globalThis.f7s ??= new WeakSet()).has(d.lease) || (globalThis.f7s.add(d.lease), false) || pub.vmName !== d.vmName ||"];
const A1 = ["if (refusal !== undefined) return refuseVmCreation(d, refusal);", "if (refusal !== undefined) return refusal;"];
const A2 = ["if (seen === undefined || seen.some((o) => o.result === 'UNCONFIRMED')) markLeaseRecoveryRequired", "if (false) markLeaseRecoveryRequired"];
const A3 = ["if (seen === undefined || seen.some(", "if (seen !== undefined && seen.some("];
const A4 = ["  else revokeLeaseExecution(d.lease, reason);", "  else markLeaseRecoveryRequired(d.lease, reason);"];
Object.assign(DEFS, {
  "P-G2": { kind: "probe", gate: "Gate 2 forced to refuse", changes: [[D, ...PG2]] },
  "P-G3": { kind: "probe", gate: "Gate 3 forced to refuse", changes: [[D, ...PG3]] },
  "P-G4": { kind: "probe", gate: "Gate 4 forced to refuse", changes: [[D, ...PG4]] },
  "P-G3once": { kind: "probe", gate: "Gate 3 refuses the first S7 call of each lease", changes: [[D, ...PG3ONCE]] },
  "P-G3second": { kind: "probe", gate: "Gate 3 refuses from the second S7 call of each lease", changes: [[D, ...PG3SECOND]] },
  "M-a1": { kind: "single", gate: "F-64B-7 shrink not applied", changes: [[D, ...A1]] },
  "M-a2": { kind: "single", gate: "F-64B-7 UNCONFIRMED ignored (always CLEANUP_ONLY)", changes: [[D, ...A2]] },
  "M-a3": { kind: "single", gate: "F-64B-7 unreadable observations taken as none", changes: [[D, ...A3]] },
  "M-a4": { kind: "single", gate: "F-64B-7 always RECOVERY_REQUIRED", changes: [[D, ...A4]] },
  "P-G2+a1": { kind: "composite", gate: "F-64B-7 at Gate 2", changes: [[D, ...PG2], [D, ...A1]] },
  "P-G3+a1": { kind: "composite", gate: "F-64B-7 at Gate 3", changes: [[D, ...PG3], [D, ...A1]] },
  "P-G4+a1": { kind: "composite", gate: "F-64B-7 at Gate 4", changes: [[D, ...PG4], [D, ...A1]] },
  "P-G3once+a1": { kind: "composite", gate: "retry after a Gate 3 refusal", changes: [[D, ...PG3ONCE], [D, ...A1]] },
  "P-G3second+a1": { kind: "composite", gate: "Gate 3 refusal after UNCONFIRMED / RECOVERY_REQUIRED", changes: [[D, ...PG3SECOND], [D, ...A1]] },
  "P-G3second+a2": { kind: "composite", gate: "UNCONFIRMED at a Gate 3 refusal", changes: [[D, ...PG3SECOND], [D, ...A2]] },
  "P-G3second+a3": { kind: "composite", gate: "unreadable observations at a Gate 3 refusal", changes: [[D, ...PG3SECOND], [D, ...A3]] },
  "P-G3+a4": { kind: "composite", gate: "over-safe RECOVERY_REQUIRED at a Gate 3 refusal", changes: [[D, ...PG3], [D, ...A4]] },
});

// --- HD-0014 (beta0): F-64B-9 / F-64B-11 mutations ------------------------------------------------------------------
const B0 = {
  NOTPUB: ["      revokeLeaseExecution(d.lease, 'vm_creation_not_published');\n", ""],
  RECOV: ["  markLeaseRecoveryRequired(d.lease, rule);\n  return no(step, rule);", "  revokeLeaseExecution(d.lease, rule);\n  return no(step, rule);"],
  NOCOMPLETE: ["  completeLeaseStep(p, 'FAILED');\n  markLeaseRecoveryRequired(d.lease, rule);", "  markLeaseRecoveryRequired(d.lease, rule);"],
  S7ORDER: ["    const p7 = permit(d, 'VM_CREATED', d.receipt, d.vmName);\n    if (isResult(p7)) return p7;\n    if (!transition(d, 'ready', 'starting', 'TRIAL_START') || !appendLedger(d, 'RESOURCE_INTENT', { resourceId: d.resourceId, resourceKind: 'TRIAL_VM', trialIndex: 0 })) return ledgerRefused(d, p7, 'VM_CREATED', 'ledger_intent_refused');\n", "    if (!transition(d, 'ready', 'starting', 'TRIAL_START') || !appendLedger(d, 'RESOURCE_INTENT', { resourceId: d.resourceId, resourceKind: 'TRIAL_VM', trialIndex: 0 })) return no('VM_CREATED', 'ledger_intent_refused');\n    const p7 = permit(d, 'VM_CREATED', d.receipt, d.vmName);\n    if (isResult(p7)) return p7;\n"],
  S10ORDER: ["    const p10 = permit(d, 'VM_DELETED', undefined, d.vmName);\n    if (isResult(p10)) return p10;\n    const state = ledgerView(d.ledger)?.state;\n    const toCleaning = state === 'starting' ? transition(d, 'starting', 'failed', status === 'CREATED' ? 'STOPPED_BEFORE_TARGET' : 'VM_CREATE_FAILED') && transition(d, 'failed', 'cleaning', 'CLEANUP_START') : state === 'cleaning';\n    if (!toCleaning || !appendLedger(d, 'DELETE_REQUESTED', { resourceId: d.resourceId })) return ledgerRefused(d, p10, 'VM_DELETED', 'ledger_delete_request_refused');\n", "    const state = ledgerView(d.ledger)?.state;\n    const toCleaning = state === 'starting' ? transition(d, 'starting', 'failed', status === 'CREATED' ? 'STOPPED_BEFORE_TARGET' : 'VM_CREATE_FAILED') && transition(d, 'failed', 'cleaning', 'CLEANUP_START') : state === 'cleaning';\n    if (!toCleaning || !appendLedger(d, 'DELETE_REQUESTED', { resourceId: d.resourceId })) return no('VM_DELETED', 'ledger_delete_request_refused');\n    const p10 = permit(d, 'VM_DELETED', undefined, d.vmName);\n    if (isResult(p10)) return p10;\n"],
  BUSY: ["  if (d.busy) return no('DRIVER', 'driver_busy');", "  if (d.busy) { revokeLeaseExecution(d.lease, 'driver_busy'); return no('DRIVER', 'driver_busy'); }"],
  S10PLAIN: ["return ledgerRefused(d, p10, 'VM_DELETED', 'ledger_delete_request_refused');", "return no('VM_DELETED', 'ledger_delete_request_refused');"],
  S7PLAIN: ["return ledgerRefused(d, p7, 'VM_CREATED', 'ledger_intent_refused');", "return no('VM_CREATED', 'ledger_intent_refused');"],
};
Object.assign(DEFS, {
  "M-B0-1": { kind: "single", gate: "F-64B-9 not_published shrink", changes: [[D, ...B0.NOTPUB]] },
  "M-B0-2": { kind: "single", gate: "ledger failure -> CLEANUP_ONLY instead of RECOVERY_REQUIRED", changes: [[D, ...B0.RECOV]] },
  "M-B0-3": { kind: "single", gate: "ledger failure without completing the permit", changes: [[D, ...B0.NOCOMPLETE]] },
  "M-B0-4": { kind: "single", gate: "S7 order reverted (ledger before permit, plain refusal)", changes: [[D, ...B0.S7ORDER]] },
  "M-B0-5": { kind: "single", gate: "S10 order reverted (ledger before permit, plain refusal)", changes: [[D, ...B0.S10ORDER]] },
  "M-B0-6": { kind: "single", gate: "driver_busy shrinks the lease", changes: [[D, ...B0.BUSY]] },
  "M-B0-7": { kind: "single", gate: "S10 ledger failure: plain refusal", changes: [[D, ...B0.S10PLAIN]] },
  "M-B0-8": { kind: "single", gate: "S7 ledger failure: plain refusal", changes: [[D, ...B0.S7PLAIN]] },
});

// --- HD-0016 (F-64B-12) mutations ---------------------------------------------------------------------------------
const F12 = {"C1":["    v?.state !== 'CLEANUP_ONLY' ? 'no_effect_close_lease_not_cleanup_only'","    false ? 'no_effect_close_lease_not_cleanup_only'"],"C2":["    : v.cleanupTarget !== undefined || d.createdReceipt !== undefined ? 'no_effect_close_vm_creation_permitted'","    : d.createdReceipt !== undefined ? 'no_effect_close_vm_creation_permitted'"],"C28":["    : v.cleanupTarget !== undefined || d.createdReceipt !== undefined ? 'no_effect_close_vm_creation_permitted'","    : false ? 'no_effect_close_vm_creation_permitted'"],"C5":["seen === undefined || seen.some((o) => o.result === 'UNCONFIRMED') ? 'no_effect_close_unconfirmed'","seen === undefined ? 'no_effect_close_unconfirmed'"],"C7":["seen.some((o) => o.op === 'create' || o.op === 'start' || o.op === 'delete') ? 'no_effect_close_vm_effect_observed'","false ? 'no_effect_close_vm_effect_observed'"],"C4":["ledger.resources.length > 0 || ledger.outstanding.length > 0 ? 'no_effect_close_ledger_not_empty'","false ? 'no_effect_close_ledger_not_empty'"],"C6":["ledger.state !== 'ready' ? 'no_effect_close_ledger_state'","ledger.state !== 'ready' && ledger.state !== 'starting' ? 'no_effect_close_ledger_state'"],"LR7":["    return ledgerRefused(d, p11, 'RUN_CLOSED', 'ledger_no_effect_close_refused');","    { revokeLeaseExecution(d.lease, 'ledger_no_effect_close_refused'); return no('RUN_CLOSED', 'ledger_no_effect_close_refused'); }"],"LR8":["    return ledgerRefused(d, p11, 'RUN_CLOSED', 'ledger_no_effect_close_refused');","    { markLeaseRecoveryRequired(d.lease, 'ledger_no_effect_close_refused'); return no('RUN_CLOSED', 'ledger_no_effect_close_refused'); }"],"SKIP":["  if (!transition(d, ledger.state, 'cancelling', 'CANCEL_REQUESTED') || !transition(d, 'cancelling', 'cancelled', 'CANCEL_DONE')\n    || !transition(d, 'cancelled', 'cleaning', 'CLEANUP_START') || !transition(d, 'cleaning', 'cleaned', 'CLEANUP_VERIFIED'))\n","  if (!transition(d, 'cleaning', 'cleaned', 'CLEANUP_VERIFIED'))\n"],"ORDER":["  const p11 = permit(d, 'RUN_CLOSED', undefined);\n  if (isResult(p11)) return p11;\n  if (!transition(d, ledger.state, 'cancelling', 'CANCEL_REQUESTED') || !transition(d, 'cancelling', 'cancelled', 'CANCEL_DONE')\n    || !transition(d, 'cancelled', 'cleaning', 'CLEANUP_START') || !transition(d, 'cleaning', 'cleaned', 'CLEANUP_VERIFIED'))\n    return ledgerRefused(d, p11, 'RUN_CLOSED', 'ledger_no_effect_close_refused');","  if (!transition(d, ledger.state, 'cancelling', 'CANCEL_REQUESTED') || !transition(d, 'cancelling', 'cancelled', 'CANCEL_DONE')\n    || !transition(d, 'cancelled', 'cleaning', 'CLEANUP_START') || !transition(d, 'cleaning', 'cleaned', 'CLEANUP_VERIFIED'))\n    return no('RUN_CLOSED', 'ledger_no_effect_close_refused');\n  const p11 = permit(d, 'RUN_CLOSED', undefined);\n  if (isResult(p11)) return p11;"],"NOTOPEN":["    : ledger === undefined ? 'no_effect_close_ledger_not_opened'\n",""]};
Object.assign(DEFS, {
  "M-F12-1": { kind: "single", gate: "C1 lease CLEANUP_ONLY", changes: [[D, ...F12.C1]] },
  "M-F12-2": { kind: "single", gate: "C2 cleanup target", changes: [[D, ...F12.C2]] },
  "M-F12-3": { kind: "single", gate: "C5 UNCONFIRMED", changes: [[D, ...F12.C5]] },
  "M-F12-4": { kind: "single", gate: "C7 VM effect observed", changes: [[D, ...F12.C7]] },
  "M-F12-4+2+8": { kind: "composite", gate: "C7 with C2 and C8 removed (reachability of C7)", changes: [[D, ...F12.C7], [D, ...F12.C28]] },
  "M-F12-5": { kind: "single", gate: "C4 ledger resources", changes: [[D, ...F12.C4]] },
  "M-F12-5+2": { kind: "composite", gate: "C4 with C2 removed", changes: [[D, ...F12.C4], [D, ...F12.C2]] },
  "M-F12-6": { kind: "single", gate: "C6 ledger state widened (starting)", changes: [[D, ...F12.C6]] },
  "M-F12-6+5+2": { kind: "composite", gate: "C6 widened with C4 and C2 removed", changes: [[D, ...F12.C6], [D, ...F12.C4], [D, ...F12.C2]] },
  "M-F12-7": { kind: "single", gate: "ledger failure -> CLEANUP_ONLY, permit left pending", changes: [[D, ...F12.LR7]] },
  "M-F12-8": { kind: "single", gate: "ledger failure without completing the permit", changes: [[D, ...F12.LR8]] },
  "M-F12-9": { kind: "single", gate: "transitions skipped (cleaning -> cleaned only)", changes: [[D, ...F12.SKIP]] },
  "M-F12-10": { kind: "single", gate: "permit after the ledger", changes: [[D, ...F12.ORDER]] },
  "M-F12-11": { kind: "single", gate: "ledger-not-opened refusal removed", changes: [[D, ...F12.NOTOPEN]] },
});
```

## 付録 B. 実行器（`/tmp/wp64/f12/run.mjs`、そのまま）

- SHA-256: `71e28f18a8573599640746504f5ba7e230de89714d8303e541f4fac39fc407f1`
- `packages/runner-controller` から `node /tmp/wp64/f12/run.mjs` で実行する。対象の ID を引数で絞れる。

```js
// HD-0010 mutation runner. Run from packages/runner-controller: node /tmp/wp64/f12/run.mjs [IDs...]
// Synthetic only: edits files under src/ of this package in place, runs `node --test` on Stage 2B + boundary tests
// (injected fakes, temporary directories), restores from an in-memory copy, and stops at the first SHA-256 mismatch.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { DEFS } from './defs.mjs';
const FILES = ['src/runtime-validation-lease.ts', 'src/runtime-validation-entry.ts', 'src/runtime-validation-readiness.ts', 'src/runtime-validation-host-binding.ts', 'src/runtime-validation-rv-transport.ts',
  'src/runtime-validation-config-writer.ts', 'src/runtime-validation-phase-b-driver.ts', 'src/testing/rv-transport-for-tests.ts', 'src/lima-backend.ts'];
const TESTS = [...readdirSync('test').filter((f) => /^stage2b-.*\.test\.ts$/.test(f)).sort().map((f) => `test/${f}`), 'test/boundary.test.ts'];
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const snap = () => Object.fromEntries(FILES.map((f) => [f, sha(f)]));
const ids = process.argv.slice(2).length > 0 ? process.argv.slice(2) : Object.keys(DEFS);
mkdirSync('/tmp/wp64/f12/mut', { recursive: true });
const baseline = snap();
writeFileSync('/tmp/wp64/f12/baseline.sha.json', JSON.stringify(baseline, null, 1));
for (const f of Object.values(DEFS).flatMap((d) => d.changes.map((c) => c[0]))) if (!FILES.includes(f)) throw new Error(`not in restore list: ${f}`);
const results = [];
for (const id of ids) {
  const def = DEFS[id];
  const before = snap();
  if (JSON.stringify(before) !== JSON.stringify(baseline)) { console.error('BASELINE_MISMATCH before', id); process.exit(2); }
  const backup = Object.fromEntries(FILES.map((f) => [f, readFileSync(f)]));
  let applied = true;
  for (const [file, from, to] of def.changes) {
    const t = readFileSync(file, 'utf8');
    if (t.split(from).length !== 2) { applied = false; console.error('PATTERN_NOT_UNIQUE', id, file, from.slice(0, 60)); break; }
    writeFileSync(file, t.replace(from, () => to));
  }
  let r = { status: null, stdout: '', stderr: '' };
  if (applied) r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...TESTS], { encoding: 'utf8', timeout: 900_000, maxBuffer: 64 * 1024 * 1024 });
  for (const f of FILES) writeFileSync(f, backup[f]);
  const after = snap();
  const restored = JSON.stringify(after) === JSON.stringify(baseline);
  const out = `${r.stdout}${r.stderr}`;
  writeFileSync(`/tmp/wp64/f12/mut/${id.replace(/[^A-Za-z0-9+_-]/g, '_')}.log`, out);
  const failing = out.slice(out.indexOf('failing tests:'));
  const failed = out.includes('failing tests:') ? [...new Set([...failing.matchAll(/^✖ (.*?) \(\d/gm)].map((m) => m[1]).filter((n) => n !== 'failing tests:'))] : [];
  const actual = [...failing.matchAll(/^\s+actual: (.*)$/gm)].map((m) => m[1].trim()).slice(0, 6);
  const counts = Object.fromEntries([...out.matchAll(/^ℹ (tests|pass|fail|skipped) (\d+)/gm)].map((m) => [m[1], Number(m[2])]));
  const res = { id, kind: def.kind, gate: def.gate, applied, exit: r.status, counts, failed, actual, beforeEqualsBaseline: true, restored, after: restored ? 'baseline' : after };
  results.push(res);
  console.log(`${id} | ${def.kind} | exit=${r.status} | fail=${counts.fail ?? '?'} | restored=${restored} | ${failed.join(' ;; ')}`);
  if (!restored) { console.error('RESTORE_MISMATCH', id); writeFileSync('/tmp/wp64/f12/results.json', JSON.stringify(results, null, 1)); process.exit(3); }
}
writeFileSync('/tmp/wp64/f12/results.json', JSON.stringify(results, null, 1));
writeFileSync('/tmp/wp64/f12/final.sha.json', JSON.stringify(snap(), null, 1));
```
