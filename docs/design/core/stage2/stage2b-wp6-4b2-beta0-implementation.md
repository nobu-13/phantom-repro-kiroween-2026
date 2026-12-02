# Stage 2B WP6-4B2-β0 実装報告（HD-0014、TEST-only、F-64B-9・F-64B-11、F-64B-12 は設計検証だけ）

- 状態: 実装済み・検証済み。独立監査待ち。β0 を CLOSED にはしていない。
- 実行: NO-GO のまま。Lima・VM・guest・network・実 OS process は NOT_RUN。
- 行っていないこと: F-64B-12 の source の変更、β1・β2、production lease・transport・authority、Policy・flag・trusted key・adapter の変更、production private root への access、merge、PR、force push。
- 結果の区分: 「synthetic」は注入した in-memory の fake と一時 directory での実行、「static」は source の文字列の検査、「NOT_RUN」は実行していないもの。**VERIFIED BY SOURCE** は source の読み、**NOT_TESTED** は未実行。synthetic の結果は production の Evidence ではない。

## 1. Commit

| 区分 | Commit |
| --- | --- |
| Baseline | `c03e575796964edb6cf9125859f939a068003fa0`（作業の開始時に HEAD と一致を確認） |
| Human Decision | `fa1553fd96d4e213487ae86dbe27a72cb9c022f4`（HD-0014 の記録だけ。SHA-256 `6b78322a1ae0329d39d2af2f4d800609455e60ab9b0d80d611fa48990ca9f052`） |
| Implementation + Test | `3f242db28060d9c302fad3506352752835df16e1` |
| Mutation・Regression・Evidence | 本文書の commit |
| Branch | `review/stage2b-wp6-4b1` |

- 実装の commit の blob の SHA-256（mutation と回帰の入力と同じ）: driver `f6efbd7a212d8c44c59ad91c078310dae4e8b244bee1ea43d69b25d8c7ef143c`、test `4cc7f0addb79c9d8b9ba235e981cd411e8a5908c53cd55b24365a76e768a2dfd`。

## 2. 変更した file

| File | 行（`git diff --numstat c03e575`） |
| --- | --- |
| `packages/runner-controller/src/runtime-validation-phase-b-driver.ts` | +22 / -5 |
| `packages/runner-controller/test/stage2b-phase-b-driver.test.ts` | +125 / -1（import の 1 行） |
| `docs/design/core/stage2/decisions/HD-0014.md` | 新規 |
| 本文書 | 新規 |

## 3. F-64B-9（S7）の修正

```diff
+function ledgerRefused(d: DriverState, p: object, step: LeaseStep, rule: string): DriverStepResult {
+  completeLeaseStep(p, 'FAILED');
+  markLeaseRecoveryRequired(d.lease, rule);
+  return no(step, rule);
+}
 …
-    if (… publishedConfigOfLease(d.lease) === undefined) return no('VM_CREATED', 'not_published');
+    if (… publishedConfigOfLease(d.lease) === undefined) {
+      revokeLeaseExecution(d.lease, 'vm_creation_not_published');
+      return no('VM_CREATED', 'not_published');
+    }
 …
     if (refusal !== undefined) return refuseVmCreation(d, refusal);
-    if (!transition(… 'ready', 'starting' …) || !appendLedger(d, 'RESOURCE_INTENT', …)) return no('VM_CREATED', 'ledger_intent_refused');
     const p7 = permit(d, 'VM_CREATED', d.receipt, d.vmName);
     if (isResult(p7)) return p7;
+    if (!transition(… 'ready', 'starting' …) || !appendLedger(d, 'RESOURCE_INTENT', …)) return ledgerRefused(d, p7, 'VM_CREATED', 'ledger_intent_refused');
```

順序: Gate 1〜4 → lease の permit（cleanup target を記録。effect ではない）→ ledger の TRANSITION → RESOURCE_INTENT → effect。

| 要件（HD-0014 §3） | 実装 | 根拠 |
| --- | --- | --- |
| 1. permit の拒否で ledger を変えない | permit を ledger の前に移した | T-B0-1（ledger の text が前後で同一） |
| 2. write-ahead を保つ | RESOURCE_INTENT は `createTrialVm` の前のまま | T-B0-9（static）。backend の `no_durable_intent` の条件は変えていない（VERIFIED BY SOURCE: `lima-backend.ts` の `createTrialVm`） |
| 3・4. TRANSITION・RESOURCE_INTENT の失敗で effect を出さない | `ledgerRefused` で return | T-B0-2・T-B0-3（create 0 件、S7 の command 0 件） |
| 5. permit を FAILED で完了し、pending を解く | `completeLeaseStep(p, 'FAILED')` | T-B0-2・T-B0-3: `revocation = 'VM_CREATED_failed'`。lease は FAILED の完了の処理の中で、pending から外した後にこの理由で縮める（VERIFIED BY SOURCE: `completeLeaseStep`）。M-B0-3 で検出 |
| 6. RECOVERY_REQUIRED | `markLeaseRecoveryRequired(d.lease, rule)` | T-B0-2・T-B0-3: `recovery = 'ledger_intent_refused'` |
| 7. `not_published` で縮める | `revokeLeaseExecution(…, 'vm_creation_not_published')` | T-B0-4 |
| 8. `driver_busy` を妨げない | 変更なし | T-B0-4（同時の S7 は `driver_busy`、lease は EXECUTION のまま、走っている S7 は SUCCEEDED）、MG6 / RC1 |
| 9. cleanup target の一貫性 | ledger に RESOURCE_INTENT があるときは、必ず S7 の permit があり、cleanup target が記録されている | T-B0-1（permit なし → cleanup target なし、intent なし）、T-B0-2・T-B0-3（cleanup target は公開済みの VM 名） |
| 10. gate の順序と authority の境界 | Gate 1〜4 は変更なし。R-D2 の目印はそのまま | boundary の R-D1〜R-D7、T-F7-5 が PASS |
| `completeLeaseStep(FAILED)` 自体の失敗 | 戻り値に関わらず `markLeaseRecoveryRequired` を呼ぶ | 拒否の経路（`permit_not_issued`、`permit_already_used`、`lease_recovery_required`、`lease_closed`、registry の sensor）は、どれも成功扱いにならず、その後で RECOVERY_REQUIRED になる（VERIFIED BY SOURCE: `completeLeaseStep`）。`ledgerRefused` が渡す permit は直前に `permit()` が出した新しい permit なので、最初の 2 つには届かない。完了の拒否を動的に起こす試験は NOT_TESTED |

## 4. F-64B-11（S10）の修正

```diff
     const hb = checkPhaseBHostBinding(d.lease, backend, 'S10');
     if (hb.length > 0) return no('VM_DELETED', `host_binding:${hb[0]}`);
+    const p10 = permit(d, 'VM_DELETED', undefined, d.vmName);
+    if (isResult(p10)) return p10;
     const state = ledgerView(d.ledger)?.state;
     const toCleaning = …;
-    if (!toCleaning || !appendLedger(d, 'DELETE_REQUESTED', …)) return no('VM_DELETED', 'ledger_delete_request_refused');
-    const p10 = permit(d, 'VM_DELETED', undefined, d.vmName);
-    if (isResult(p10)) return p10;
+    if (!toCleaning || !appendLedger(d, 'DELETE_REQUESTED', …)) return ledgerRefused(d, p10, 'VM_DELETED', 'ledger_delete_request_refused');
```

順序: host binding の検査 → lease の permit → ledger の TRANSITION（`starting → failed → cleaning`）→ DELETE_REQUESTED → effect。

| 要件（HD-0014 §4） | 根拠 |
| --- | --- |
| permit の拒否で DELETE_REQUESTED を書かない | T-B0-5（lease を RECOVERY_REQUIRED にした後の S10: rule `lease_recovery_required`、ledger の text が前後で同一、delete 0 件） |
| ledger の失敗で permit を FAILED で完了 | T-B0-6〜T-B0-8: `recovery = 'VM_DELETED_failed'`（lease は VM_DELETED の FAILED を RECOVERY_REQUIRED にする。VERIFIED BY SOURCE: `completeLeaseStep` の R3）。M-B0-3 と M-B0-7 で検出 |
| 不確かさは RECOVERY_REQUIRED | T-B0-6〜T-B0-8 |
| 確認していない削除を成功にしない | T-B0-6〜T-B0-8: ledger の資源は `CREATED` のまま。delete の command 0 件 |
| S10 の既存の 4 条件 | 変更なし。S10-1〜S10-11、UL1〜UL3、EC3 が PASS |
| S10 / S11 の正常系 | positive（S3〜S11）、S7-2 / S10-2、S10-3 が PASS |
| 一部だけ成功した遷移からの再試行の禁止 | T-B0-7（`starting → failed` だけ書けた状態）: 2 回目の S10 は lease が拒否し、delete 0 件、S11 も拒否 |
| permit の失敗と ledger の失敗を区別 | permit の拒否は lease の規則の rule（例 `lease_recovery_required`）を返し、ledger は変えない。ledger の失敗は `ledger_delete_request_refused` を返し、permit を完了して RECOVERY_REQUIRED |

## 5. Permit・Ledger・Effect の整合

| 状態 | 修正後に成り立つこと | 試験 |
| --- | --- | --- |
| ledger に RESOURCE_INTENT がある | 同じ lease に S7 の permit が出ていて、cleanup target がある | T-B0-1〜T-B0-3 |
| ledger に DELETE_REQUESTED がある | 同じ lease に S10 の permit が出ている | T-B0-5〜T-B0-8 |
| permit が出たのに ledger を書けなかった | permit は FAILED で完了し、lease は RECOVERY_REQUIRED、effect なし | T-B0-2・T-B0-3・T-B0-6〜T-B0-8 |
| effect（create / delete）が発行された | permit の slot と、その前の write-ahead の記録がある | 既存の positive、S7-1、S10-* |

修正の前の測定（synthetic。最終の test の file を、修正の前の driver（`d78309af…d9e3`、`c03e575` の版）で実行）:

- driver の test は 41 件のうち 32 件 PASS、T-B0-1〜T-B0-9 の 9 件が FAIL。
- 主な実測は次のとおり。

| Test | 修正前の実測 |
| --- | --- |
| T-B0-1 | ledger の text が変わった（permit なしで TRANSITION と RESOURCE_INTENT が書かれた） |
| T-B0-2・T-B0-3 | cleanup target が `undefined`（permit を求める前に止まった） |
| T-B0-4 | `not_published` の後も `EXECUTION` |
| T-B0-5 | ledger の text が変わった（permit の拒否の前に DELETE_REQUESTED が書かれた） |
| T-B0-6〜T-B0-8 | `EXECUTION` のまま |
| T-B0-9 | 順序の静的な検査が FAIL |

## 6. F-64B-12（effect のない run の終了）の設計検証（source の変更なし）

| 項目 | 結果 | 根拠 |
| --- | --- | --- |
| cleanup target のない run の lease の終了条件 | `RUN_CLOSED` は、`cleanupTarget === undefined` なら前の receipt を要らない（previous は undefined でなければ違反）。pending の permit がないこと（`permits_outstanding`）、RECOVERY_REQUIRED でないこと。完了で effect の計画は空なので `CLOSED` になる | VERIFIED BY SOURCE: `requestLeaseStep`（`RUN_CLOSED` の `required`、`permits_outstanding`）、`completeLeaseStep`、`LEASE_EFFECT_PLAN.RUN_CLOSED = []` |
| `deletedReceipt` を要らない正当な経路 | lease の側にはある（上）。driver の `closePhaseBForTests` は `d.deletedReceipt` と ledger の `outstanding` が空であることを常に要るので、**今の driver では閉じられない** | VERIFIED BY SOURCE: `closePhaseBForTests` |
| ledger の遷移と cause | `ready → cancelling`（`CANCEL_REQUESTED`）→ `cancelled`（`CANCEL_DONE`）→ `cleaning`（`CLEANUP_START`）→ `cleaned`（`CLEANUP_VERIFIED`）。`preflight`・`materializing` からも `cancelling` に進める | VERIFIED BY SOURCE: `state-machine.ts` の `ALLOWED_TRANSITIONS`、`ledger.ts` の `TRANSITION_CAUSES` |
| `checkAppend` の受理の条件 | cause が集合にあること、`from` が今の状態、遷移が許されること、`cleaned` には outstanding が 0、`ADMISSION_REJECTED` と `preflight → failed` の特別の規則（ここには当たらない）、`cleaned` の後は何も書けない | VERIFIED BY SOURCE: `ledger.ts` の `checkAppend` の TRANSITION の分岐。この遷移と cause の組の実際の受理は NOT_TESTED |
| pending の permit | `ledgerRefused` は permit を完了するので残らない（§3）。それ以外で pending が残るのは、`createTrialVm` か `deleteTrialVm` の実行中だけ（`serial` で直列） | VERIFIED BY SOURCE |
| 資源の作成が発行されていないことの証明 | `cleanupTarget === undefined` なら S7 の permit は出ていない（permit を出すときにだけ記録する）。RV の gate は create の slot を consume してから fake に渡すので、permit がなければ create は発行されない | VERIFIED BY SOURCE: `requestLeaseStep`、`runtime-validation-rv-transport.ts` の `run` |
| UNKNOWN / UNCONFIRMED がある場合 | 閉じない。UNCONFIRMED の観測が 1 件でもあれば RECOVERY_REQUIRED（HD-0012 の `refuseVmCreation` と同じ規則） | 設計 |
| effect のない run を CLOSED にしてよい条件（案） | (1) lease が CLEANUP_ONLY（RECOVERY_REQUIRED でない）、(2) `cleanupTarget === undefined`、(3) pending の permit がない、(4) ledger の資源が 0 で outstanding が 0、(5) gate の観測に UNCONFIRMED がない、(6) ledger の状態が `preflight`・`materializing`・`ready`（または途中まで進んだ `cancelling`・`cancelled`・`cleaning`） | 設計 |

- **修正案（未実装）:** `closePhaseBForTests` に、上の (1)〜(6) を満たすときだけの分岐を足す。ledger を `cancelling → cancelled → cleaning → cleaned` と進め、`RUN_CLOSED` の permit を前の receipt なしで求めて SUCCEEDED で完了する。ledger の書き込みの失敗は `ledgerRefused` と同じく RECOVERY_REQUIRED。
- 変更の範囲: `src/runtime-validation-phase-b-driver.ts` の `closePhaseBForTests` だけ（見込み）。
- 試験の案（NOT_TESTED）:
  - T-B0-1 の後の S11 が CLOSED になり、ledger が `cleaned` になる。
  - S6 の失敗の後の S11 が CLOSED になる。
  - UNCONFIRMED がある、cleanup target がある、資源がある、のどれかのときは閉じない。
  - ledger の失敗は RECOVERY_REQUIRED になる。
- mutation の案:
  - 条件 (2)・(4)・(5) をそれぞれ外す（作成済みの run、UNCONFIRMED の run を閉じてしまうのを検出する）。
  - ledger の失敗を CLEANUP_ONLY にする。
- **残るリスク（未解決）:**
  - ledger に RUN_OPENED がない run（S4 の前で止まった run）は、ledger を進められない。registry の `closeRun` は driver の外にある（OPEN）。
  - production では、registry の audit が閉じていない run として次の run を拒否する（fail closed）。
- **F-64B-12 は未解決のまま**。今の driver は、S7 の permit の前に止まった run を CLOSED にできない。T-B0-1 では S10 が `no_resource_intent` で止まり、S11 は `deletion_not_verified` のまま閉じられない（source から確認。T-B0-1 は S10 までを照合し、S11 は照合していない）。HD-0014 の範囲では変更しない。

## 7. Test

| Test | 内容 | 区分 | 修正前 | 修正後 |
| --- | --- | --- | --- | --- |
| T-B0-1 | S7 の permit の拒否（lease を先に CLEANUP_ONLY に）: ledger の不変、cleanup target なし、create なし。S10 は `no_resource_intent` で何も書かない | synthetic | FAIL | PASS |
| T-B0-2 | S7 の TRANSITION（`"to":"starting"`）の書き込みの失敗 | synthetic | FAIL | PASS |
| T-B0-3 | S7 の RESOURCE_INTENT の書き込みの失敗 | synthetic | FAIL | PASS |
| T-B0-4 | `not_published` で CLEANUP_ONLY。`driver_busy` は変えない | synthetic | FAIL | PASS |
| T-B0-5 | S10 の permit の拒否: ledger の不変、delete なし、RECOVERY_REQUIRED のまま（単調性） | synthetic | FAIL | PASS |
| T-B0-6 | S10 の `starting → failed` の書き込みの失敗 | synthetic | FAIL | PASS |
| T-B0-7 | S10 の `failed → cleaning` の書き込みの失敗（一部だけ成功した遷移） | synthetic | FAIL | PASS |
| T-B0-8 | S10 の DELETE_REQUESTED の書き込みの失敗 | synthetic | FAIL | PASS |
| T-B0-9 | S7・S10 で permit が ledger より前。`ledgerRefused` は完了してから RECOVERY_REQUIRED | static | FAIL | PASS |

| 範囲 | 件数 | 結果（実測） |
| --- | --- | --- |
| `stage2b-phase-b-driver.test.ts` | 41（32 + 9） | 41 PASS / 0 FAIL / 0 SKIP |
| `stage2b-*.test.ts` + `boundary.test.ts` | 301 | 301 PASS / 0 FAIL / 0 SKIP（exit 0） |

- 既存の試験との対応:
  - 正常系の S7 → S10 → S11 は positive。
  - CLEANUP_ONLY / RECOVERY_REQUIRED の単調性は T-F7-3 と T-B0-5。
  - No Effect / UNKNOWN / UNCONFIRMED の区別は S7-4 / S10-1、UL1〜UL3、S10-7、S10-10、T-F7-2。
  - 再試行と二重の effect の防止は T-B0-2・T-B0-3・T-B0-7、T-F7-1〜T-F7-4。
  - これらは変更せず PASS した。

## 8. Mutation Matrix

### 方法と復元の検査

- 実行器と定義は repository の外（`/tmp/wp64/b0/run.mjs`、`/tmp/wp64/b0/defs.mjs`）にあるので、内容を付録 A・B にそのまま載せた。
- 手順（`packages/runner-controller` から `node /tmp/wp64/b0/run.mjs`）:
  1. 9 file の SHA-256 を baseline と比べる。
  2. mutation を 1 件当て、`stage2b-*.test.ts` と `boundary.test.ts` を spec の reporter で実行する。
  3. memory の copy から戻す。
  4. もう一度 SHA-256 を比べる。違えばそこで止まる。
- 結果: 45 / 45 が `restored=true`。実行の後の 9 file は baseline と完全に一致し、driver と test は commit した blob と同じ。

| File | Baseline の SHA-256（前後で一致） |
| --- | --- |
| `src/runtime-validation-lease.ts` | `6a2ea901293a858fe57bd1ceaf28fc362662f65d271fa789f4c098eee1874e3b` |
| `src/runtime-validation-entry.ts` | `2c87e4b1faee1091f141e2527835215d0334398055c7aaa45c34998372df64b2` |
| `src/runtime-validation-readiness.ts` | `4df06ec8a745712dbe332e2932497f60e2851d7c31cd1e9014f4669722a821fe` |
| `src/runtime-validation-host-binding.ts` | `701696c5f8ec69baa404db9526bcc75dc27f915f5659ceeb3918e0a8561eb27d` |
| `src/runtime-validation-rv-transport.ts` | `ecdfc2aeabc8e54ea0812b8065f4e27dd7f2a9fa468a0649df809054ecd26fbb` |
| `src/runtime-validation-config-writer.ts` | `8c99982d02e0c1c68955f9def471b560a3886b044c23ecb8048c9ebd97c10bb8` |
| `src/runtime-validation-phase-b-driver.ts` | `f6efbd7a212d8c44c59ad91c078310dae4e8b244bee1ea43d69b25d8c7ef143c` |
| `src/testing/rv-transport-for-tests.ts` | `1e05a1d80bdacef73ac6cbfc68e9b81e9f89b3f5df63c9426cd5376bd5fd71b4` |
| `src/lima-backend.ts` | `5e71a140fceb36757c41d1a4a6bed4abdf7a1a15ad7cbc39b01e71cb147eb92c` |

### β0 の mutation（単独 8 件）

| ID | 変更 | 対象 | 検出した test（実測） | 判定 |
| --- | --- | --- | --- | --- |
| M-B0-1 | `not_published` で縮めない | §3 の 7 | T-B0-4（実測 `EXECUTION`） | DETECTED（動的） |
| M-B0-2 | ledger の失敗を CLEANUP_ONLY にする | §3 の 6 | T-B0-2・T-B0-3（実測 `CLEANUP_ONLY`）、T-B0-9 | DETECTED（動的）。S10 では、lease が VM_DELETED の FAILED を自分で RECOVERY_REQUIRED にするので、この変更は観測されない（S10 の成分は等価。VERIFIED BY SOURCE: `completeLeaseStep` の R3） |
| M-B0-3 | ledger の失敗で permit を完了しない | §3 の 5、§4 | T-B0-2・T-B0-3（`revocation` が `undefined`）、T-B0-6〜T-B0-8（`recovery` が `ledger_delete_request_refused`）、T-B0-9 | DETECTED（動的） |
| M-B0-4 | S7 を修正前の順序に戻す（ledger の後で permit、単純な拒否） | §3 の 1・9 | T-B0-1（ledger の text が変わる）、T-B0-2・T-B0-3（cleanup target が `undefined`）、T-B0-9 | DETECTED（動的） |
| M-B0-5 | S10 を修正前の順序に戻す | §4 | T-B0-5（ledger の text が変わる）、T-B0-6〜T-B0-8（`EXECUTION`）、T-B0-9 | DETECTED（動的） |
| M-B0-6 | `driver_busy` でも縮める | §3 の 8 | T-B0-4（`driver_busy changes nothing` で実測 `CLEANUP_ONLY`）、MG6 / RC1 | DETECTED（動的） |
| M-B0-7 | S10 の ledger の失敗を単純な拒否にする | §4 | T-B0-6〜T-B0-8（`EXECUTION`） | DETECTED（動的） |
| M-B0-8 | S7 の ledger の失敗を単純な拒否にする | §3 の 5・6 | T-B0-2・T-B0-3（`revocation` が `undefined`） | DETECTED（動的） |

### HD-0010・HD-0012 の mutation の再実行（37 件）

- 判定は HD-0012 と同じだった。
  - DETECTED（動的）21
  - DETECTED（static のみ）5（M-G2a、M-a1〜M-a4）
  - EQUIVALENT 5（M-G3a、M-G3b、M-G3c、M-F6+G3b、P-G3second+a3）
  - SURVIVED 1（M-G2a+、Gate 2 について動的）
  - PROBE 5（P-G2、P-G3、P-G4、P-G3once、P-G3second）
- 失敗の件数は、新しい T-B0 の試験が加わったので一部の ID で増えた（例: probe の下では T-B0 の試験も失敗する）。判定の根拠になる試験の結果（T-G2、T-G3b-1、T-G3c、T-F7-1〜T-F7-5）は HD-0012 と同じ。
- 等価の根拠は HD-0010 追補 §5 と HD-0012 報告 §6 のとおり。今回の source の変更は gate の本文と `refuseVmCreation` を動かしていない。

### 集計（実際の ID 45 件から数えた）

| 区分 | 件数 |
| --- | --- |
| DETECTED（動的） | 29（β0 の 8、HD-0010・HD-0012 の 21） |
| DETECTED（static のみ） | 5 |
| EQUIVALENT | 5 |
| SURVIVED | 1 |
| PROBE | 5 |
| NOT_EXECUTED | 0 |

- static のみの検出を動的な検出として数えていない。
- 予定した複合 `M-B0-2+5` は、対象の gate を持たないので、実行の前に定義から外した（件数を合わせるための mutation を作らない）。

## 9. 回帰（実装の commit の直前、`/tmp/wp64/regress.sh b0reg`）

| Command | 終了コード | 結果（実測） |
| --- | --- | --- |
| `npm run typecheck` | 0 | OK（lint と build の script はない） |
| `npm test`（1 回目） | **1** | runner-controller ほか 1132 PASS / 0 FAIL。vitest は 370 / 371。失敗したのは `apps/studio` の `test/renderer/target.test.tsx > Target & Conditions > typing never saves: no implicit persistence`（`Test timed out in 5000ms`） |
| `npm test`（再実行） | 0 | 1132 PASS、vitest 371 / 371、candidate-generator 55 / 55 |
| Stage 2B + boundary | 0 | 301 PASS |
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95; product=NOT_RUN; IDE=NOT_RUN` |
| `node --test tools/prep/check.test.mjs` | 0 | 136 PASS |
| `node --test tools/b2-entry/test/` | 0 | 155 PASS |
| `npm run test:b1` | 0 | 109 件（107 PASS、2 SKIP: Sandbox が socket の待ち受けを拒否する。baseline と同じ） |
| `git diff --check` | 0 | 問題なし |

- 1 回目の `npm test` の失敗は、既知の vitest の flaky（F-64-1、WP6-4A の A2 で同じ test の timeout）。`apps/studio` は `c03e575` から変更していない（`git diff --quiet c03e575 -- apps/studio`）。原因を記録してから再実行し、exit 0 を確かめてから commit した。HD-0014 による回帰ではない。
- 新しい FAIL はない。SKIP の 2 件は baseline と同じ。
- 環境: macOS（darwin）、zsh、Node.js v26.8.1、Kiro の Sandbox の中（外への network は拒否される）。

## 10. Authority Boundary

| 確認 | 結果（実測） |
| --- | --- |
| 変更した file | `git diff --name-only c03e575` が HD-0014、driver、driver の test だけ（本文書の前） |
| Policy | SHA-256 `24366323…701755`、`c03e575` と同一 |
| pin 済みの test、boundary | `stage2b-entry-admission.test.ts`、`stage2b-refusal-boundary.test.ts`、`boundary.test.ts` が同一 |
| production flag | `graph.mjs` の HEAD と作業木の flag の一覧が同一（11 件） |
| export | driver 7、package の entry 236（変更なし） |
| 他の src | driver 以外の `packages/runner-controller/src` が `c03e575` と同一 |
| import graph | index の closure 45、循環は既存の 2 つ |
| 新しい import | なし（`completeLeaseStep`、`markLeaseRecoveryRequired`、`revokeLeaseExecution` は既に driver が import していた） |

## 11. 未解決の指摘

| ID | 状態 | 内容 |
| --- | --- | --- |
| F-64B-9 | **修正済み（TEST の driver）** | `3f242db` |
| F-64B-11 | **修正済み（TEST の driver）** | `3f242db` |
| F-64B-12 | 未解決（P2 の提案） | §6。S7 の permit の前に止まった run を、今の driver は CLOSED にできない。修正案は §6、実装は未承認 |
| F-64B-13（新規） | 情報 | `completeLeaseStep(FAILED)` の拒否を動的に起こす試験はない（§3 の最後の行）。source から、拒否されても RECOVERY_REQUIRED になることは確認した |
| F-64B-8 | 再発（手順） | Sandbox が直前に書いた file・directory の古い内容を返すことが 3 回あった（log の file がない、directory が空）。待ってから読み直し、結果は 2 回目の読みで記録した。復元の完全性は SHA-256 と git で確かめた |
| F-64-1 | 再発（情報） | vitest の `target.test.tsx` の timeout（§9） |
| F-64B-10、N-B7〜N-B9、β1・β2 の前提（HDR-02 案 A、HDR-03、HDR-33-P、HDR-35、WP6-5R、HDR-07） | 変更なし | 設計書のとおり |

## 12. β0 CLOSED の推奨

| 対象 | 推奨 |
| --- | --- |
| WP6-4B2-β0（F-64B-9・F-64B-11） | **GO を推奨**（独立監査で本文書と commit の差分を確かめた後）。条件: F-64B-12 を未解決のまま受け入れること |
| β1・β2、Production Authority、Production Execution | **NO-GO** |

- β0 を CLOSED にはしていない。最終の判断は独立監査が行う。

## 付録 A. Mutation の定義（`/tmp/wp64/b0/defs.mjs`、そのまま）

- SHA-256: `0243e1dbf03ad46e10265318ab4f7afb72bae2651e2fb72a1c80894f8a6d420a`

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
```

## 付録 B. 実行器（`/tmp/wp64/b0/run.mjs`、そのまま）

- SHA-256: `53aa1026b41287b229698dbc80979027a11017d2414c26e7d85a0a6bda9ffe39`
- `packages/runner-controller` から `node /tmp/wp64/b0/run.mjs` で実行する。対象の ID を引数で絞れる。

```js
// HD-0010 mutation runner. Run from packages/runner-controller: node /tmp/wp64/b0/run.mjs [IDs...]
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
mkdirSync('/tmp/wp64/b0/mut', { recursive: true });
const baseline = snap();
writeFileSync('/tmp/wp64/b0/baseline.sha.json', JSON.stringify(baseline, null, 1));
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
  writeFileSync(`/tmp/wp64/b0/mut/${id.replace(/[^A-Za-z0-9+_-]/g, '_')}.log`, out);
  const failing = out.slice(out.indexOf('failing tests:'));
  const failed = out.includes('failing tests:') ? [...new Set([...failing.matchAll(/^✖ (.*?) \(\d/gm)].map((m) => m[1]).filter((n) => n !== 'failing tests:'))] : [];
  const actual = [...failing.matchAll(/^\s+actual: (.*)$/gm)].map((m) => m[1].trim()).slice(0, 6);
  const counts = Object.fromEntries([...out.matchAll(/^ℹ (tests|pass|fail|skipped) (\d+)/gm)].map((m) => [m[1], Number(m[2])]));
  const res = { id, kind: def.kind, gate: def.gate, applied, exit: r.status, counts, failed, actual, beforeEqualsBaseline: true, restored, after: restored ? 'baseline' : after };
  results.push(res);
  console.log(`${id} | ${def.kind} | exit=${r.status} | fail=${counts.fail ?? '?'} | restored=${restored} | ${failed.join(' ;; ')}`);
  if (!restored) { console.error('RESTORE_MISMATCH', id); writeFileSync('/tmp/wp64/b0/results.json', JSON.stringify(results, null, 1)); process.exit(3); }
}
writeFileSync('/tmp/wp64/b0/results.json', JSON.stringify(results, null, 1));
writeFileSync('/tmp/wp64/b0/final.sha.json', JSON.stringify(snap(), null, 1));
```
