# Stage 2B WP6-4B2-α 実装報告（HD-0012、TEST-only、F-64B-7 Lease Safety）

- 状態: 実装済み・検証済み。独立監査待ち。WP6-4B2-α を CLOSED にはしていない。
- 実行: NO-GO のまま。Lima・VM・guest・network・実 OS process は NOT_RUN。
- 行っていないこと: WP6-4B2-β、production lease、production transport、real OS adapter、production private root への access、Policy・production flag・trusted key の変更、merge、PR、force push。
- 結果の区分: 「synthetic」は注入した in-memory の fake と一時 directory での実行、「static」は source の文字列の検査、「NOT_RUN」は実行していないもの。synthetic の結果は production の Evidence ではない。

## 1. Commit

| 区分 | Commit |
| --- | --- |
| Audited Baseline | `5671252391874d580696cd90d2ca0738d8d6a828`（作業の開始時に HEAD と一致を確認） |
| Human Decision | `b57b9be19641d758dd61bc29cd5f0c1179dde6e5`（HD-0012 の記録だけ。file の SHA-256 `4d2f083a50e54f0b9188e309ec9a5dc7350407f15c8dac6bc67c53259016f00a`） |
| Implementation | `b728848a1b4229c6c9af987a1b5a13c36c7552fa`（Source 1 + Test 1） |
| Evidence | 本文書の commit |
| Branch | `review/stage2b-wp6-4b1` |

- 実装の commit の blob の SHA-256 は、mutation の実行と回帰の入力と同じ: driver `d78309af2319926e32aa8c7ab00b55d34fe59961f83708c3b599e6b9e578d9e3`、test `82b2ec842c20e5eaa4e93fe8f4e668e9778646a5de1b28b723a218f27c309139`。

## 2. 変更した file

| File | 行（`git diff --numstat 5671252`） |
| --- | --- |
| `packages/runner-controller/src/runtime-validation-phase-b-driver.ts` | +27 / -10 |
| `packages/runner-controller/test/stage2b-phase-b-driver.test.ts` | +92 / -0 |
| `docs/design/core/stage2/decisions/HD-0012.md` | 新規 |
| 本文書 | 新規 |

- 他の src、Policy、pin 済みの test、`boundary.test.ts`、`index.ts` は `5671252` と同一（§8）。

## 3. F-64B-7 の修正内容

```diff
+function refuseVmCreation(d: DriverState, refusal: DriverStepResult): DriverStepResult {
+  const seen = rvTransportObservations(d.gate);
+  const reason = `vm_creation_gate_${refusal.ok ? 'refused' : refusal.rule}`;
+  if (seen === undefined || seen.some((o) => o.result === 'UNCONFIRMED')) markLeaseRecoveryRequired(d.lease, reason);
+  else revokeLeaseExecution(d.lease, reason);
+  return refusal;
+}
 …
+    const refusal = ((): DriverStepResult | undefined => {
       // Gate 2 … return no('VM_CREATED', `vm_creation_binding:${vc[0]}`);
       // Gate 3 … return no('VM_CREATED', 'published_config_mismatch');
       // Gate 4 … return no('VM_CREATED', 'lease_gate_mismatch');
+      return undefined;
+    })();
+    if (refusal !== undefined) return refuseVmCreation(d, refusal);
```

- Gate 2〜4 の本文、順序、拒否の規則は変えていない。Gate 1（`checkPhaseBHostBinding`）は今までどおり自分で lease を縮める。boundary の R-D2 の目印（gate の順序、`if (vc.length > 0) return no('VM_CREATED'` ほか）はそのまま。
- 既存の lease の API（`revokeLeaseExecution`、`markLeaseRecoveryRequired`）と gate の観測（`rvTransportObservations`）だけを使う。新しい authority、export（driver の export は 7 のまま、package の entry は 236 のまま）、Policy の解釈は加えていない。
- 不確かさの判定: gate の観測が読めない（`undefined`）か、UNCONFIRMED が 1 件でもあれば RECOVERY_REQUIRED。どちらでもなければ CLEANUP_ONLY。既存の API で安全に判断できない場合（読めない場合）は RECOVERY_REQUIRED にした。
- 単調性: `revoke` は EXECUTION のときだけ状態を変え、`toRecovery` は RECOVERY_REQUIRED へだけ動かす（lease の source、T-F7-5 で静的に固定）。RECOVERY_REQUIRED から CLEANUP_ONLY に戻る API はない。
- 再試行: lease が EXECUTION でなくなるので、同じ lease の S7 の permit は出ない（lease の既存の `lease_execution_revoked`）。

## 4. Gate 2〜4 の拒否のときの状態

| 拒否の時点の観測 | 拒否の前の lease | 拒否の後の lease | 理由の記録 |
| --- | --- | --- | --- |
| UNCONFIRMED なし、観測は読める | EXECUTION | CLEANUP_ONLY | `revocation = vm_creation_gate_<rule>` |
| UNCONFIRMED あり、または観測が読めない | EXECUTION / CLEANUP_ONLY | RECOVERY_REQUIRED | `recovery = vm_creation_gate_<rule>` |
| どちらでも | RECOVERY_REQUIRED | RECOVERY_REQUIRED（変わらない） | 既存の理由のまま |

- Gate 2〜4 は、合成の試験で到達できるどの状態でも、Gate 1 より先に拒否しない（HD-0010 追補 §5）。そのため、この修正は多重の防御で、Gate 2〜4 の拒否の状態は fault injection の mutation（§6 の probe）か、HD-0010 の到達の確認の mutation でだけ作れる。

## 5. Test

| Test | 内容 | 区分 | 結果 |
| --- | --- | --- | --- |
| T-F7-1 | effect を発行していない S7。SUCCEEDED なら正常系のまま（create 1 件）。拒否されたら、EXECUTION でない、Gate 2〜4 の拒否なら CLEANUP_ONLY と理由、同じ lease の再試行は拒否され create なし | synthetic | PASS（正常系） |
| T-F7-2 | S7 の listing が timeout（UNCONFIRMED）した後の 2 回目の S7。拒否されること、Gate 2〜4 の拒否なら RECOVERY_REQUIRED、create なし | synthetic | PASS（2 回目は `ledger_intent_refused`、CLEANUP_ONLY のまま） |
| T-F7-3 | create が UNKNOWN、S10 で RECOVERY_REQUIRED の後の S7。拒否され、RECOVERY_REQUIRED のまま、2 回目の create なし | synthetic | PASS（`ledger_intent_refused`、RECOVERY_REQUIRED のまま） |
| T-F7-4 | Gate 1 の拒否（公開済み構成の変更）: CLEANUP_ONLY、再試行で create なし | synthetic | PASS |
| T-F7-5 | Gate 2〜4 が 1 つの拒否の block に入り、`refuseVmCreation` を通ること。lease の `revoke` と `toRecovery` の単調性 | static | PASS |
| 既存の driver の test（HD-0010 まで） | 正常系、Cleanup / Recovery の既存の保証（S10-1〜S10-11、UL1〜UL3 ほか）、TEST / production の分離（EV-1 / PX2、RG-1〜RG-6、R-D3、R-D5） | synthetic / static | PASS（変更なし） |

| 範囲 | 件数 | 結果（実測） |
| --- | --- | --- |
| `stage2b-phase-b-driver.test.ts` | 32（27 + 5） | 32 PASS / 0 FAIL / 0 SKIP |
| `stage2b-*.test.ts` + `boundary.test.ts` | 292 | 292 PASS / 0 FAIL / 0 SKIP（exit 0） |

- T-F7-1〜T-F7-4 は、`t.diagnostic` で拒否の規則と lease の状態を log に残す（PASS のときも記録される）。

## 6. Mutation Matrix

### 方法と復元の検査

- 実行器: `/tmp/wp64/a12/run.mjs`、定義: `/tmp/wp64/a12/defs.mjs`（repository の外）。HD-0010 の実行器と同じ。
  - 1 件ずつ当て、`stage2b-*.test.ts` と `boundary.test.ts` を実行し、memory の copy から戻す。
  - 9 file の SHA-256 を実行の前後で baseline と比べ、違えば止まる。
- 結果: 37 / 37 が `restored=true`。実行の後の 9 file は baseline と完全に一致し、driver と test は commit した blob の SHA-256 と同じ。

| File | Baseline の SHA-256（前後で一致） |
| --- | --- |
| `src/runtime-validation-lease.ts` | `6a2ea901293a858fe57bd1ceaf28fc362662f65d271fa789f4c098eee1874e3b` |
| `src/runtime-validation-entry.ts` | `2c87e4b1faee1091f141e2527835215d0334398055c7aaa45c34998372df64b2` |
| `src/runtime-validation-readiness.ts` | `4df06ec8a745712dbe332e2932497f60e2851d7c31cd1e9014f4669722a821fe` |
| `src/runtime-validation-host-binding.ts` | `701696c5f8ec69baa404db9526bcc75dc27f915f5659ceeb3918e0a8561eb27d` |
| `src/runtime-validation-rv-transport.ts` | `ecdfc2aeabc8e54ea0812b8065f4e27dd7f2a9fa468a0649df809054ecd26fbb` |
| `src/runtime-validation-config-writer.ts` | `8c99982d02e0c1c68955f9def471b560a3886b044c23ecb8048c9ebd97c10bb8` |
| `src/runtime-validation-phase-b-driver.ts` | `d78309af2319926e32aa8c7ab00b55d34fe59961f83708c3b599e6b9e578d9e3` |
| `src/testing/rv-transport-for-tests.ts` | `1e05a1d80bdacef73ac6cbfc68e9b81e9f89b3f5df63c9426cd5376bd5fd71b4` |
| `src/lima-backend.ts` | `5e71a140fceb36757c41d1a4a6bed4abdf7a1a15ad7cbc39b01e71cb147eb92c` |

### 判定の基準（HD-0010 と同じ）

- DETECTED（動的）: 対象の gate に実際に到達し、弱めたことで synthetic な test の結果が変わったもの。
- DETECTED（static のみ）: source の文字列の検査だけが失敗したもの。
- EQUIVALENT: 差が観測できず、source と制御の流れからその理由を示せるもの。
- SURVIVED: 差が観測できず、等価とも示せないもの。
- PROBE: 検出の対象ではなく、gate に拒否させて性質を確かめるための fault injection。

### HD-0010 の mutation の再実行（20 件。Gate 2 の pattern だけ、新しい字下げに合わせた）

| 判定 | ID | 前回（HD-0010）からの違い |
| --- | --- | --- |
| DETECTED（動的） 14 | M-G3b′、M-G3c0、M-G2h、M-F6、M-F6a、M-G3a0、M-G3a+、M-G3b+、M-F6+G3b′、M-F6+G3b+、M-G3c+、M-G2r+、M-G2a++、M-G2-all | Gate 2〜4 が拒否したときの lease の状態が、`EXECUTION` から **`CLEANUP_ONLY`** に変わった（下の表）。T-F7-5 と T-F7-4 の失敗が加わった mutation もある |
| DETECTED（static のみ） 1 | M-G2a | R-D2、MG2 / MG3 に加え、T-F7-5 も検出 |
| EQUIVALENT 4 | M-G3a、M-G3b、M-G3c、M-F6+G3b | 根拠は HD-0010 追補 §5 と同じ（source の変更は gate の本文を動かしていない） |
| SURVIVED 1 | M-G2a+（Gate 2 について、動的） | static の T-F7-5 と R-D2・MG2 / MG3 が検出する |

到達の確認の mutation で、lease の状態が変わったことを実測した（修正の前は HD-0010 の結果）:

| Mutation | 拒否した gate（実測） | HD-0010（修正前）の state | HD-0012（修正後）の state |
| --- | --- | --- | --- |
| M-G2r+ | Gate 2 `vm_creation_binding:vm_config_not_bound_to_admission`（T-G2） | EXECUTION | **CLEANUP_ONLY** |
| M-G2a++ | Gate 3 `published_config_mismatch`（T-G2） | EXECUTION | **CLEANUP_ONLY** |
| M-F6+G3b′ | Gate 3 `published_config_mismatch`（T-G3b-1） | EXECUTION | **CLEANUP_ONLY** |
| M-G3c0 | Gate 3 `published_config_mismatch`（T-G3c） | EXECUTION（状態の照合で失敗） | 状態の照合を通り、最後の rule の照合で失敗（**CLEANUP_ONLY**） |

### HD-0012 の probe（fault injection、5 件）

| ID | 変更 | 実測 |
| --- | --- | --- |
| P-G2 | Gate 2 の条件を `true` に | T-F7-1 PASS: `rule=vm_creation_binding:undefined`、EXECUTION → **CLEANUP_ONLY**、再試行も Gate 2 で拒否 |
| P-G3 | Gate 3 の条件を `true` に | T-F7-1 PASS: `published_config_mismatch`、→ **CLEANUP_ONLY** |
| P-G4 | Gate 4 の条件を `true` に | T-F7-1 PASS: `lease_gate_mismatch`、→ **CLEANUP_ONLY** |
| P-G3once | lease ごとの最初の S7 だけ Gate 3 が拒否 | T-F7-1 PASS: 1 回目 → CLEANUP_ONLY、**再試行は gate を通った後に lease が `lease_execution_revoked` で拒否**、create なし |
| P-G3second | lease ごとの 2 回目以降の S7 で Gate 3 が拒否 | T-F7-2 PASS: UNCONFIRMED があるので CLEANUP_ONLY → **RECOVERY_REQUIRED**。T-F7-3 PASS: RECOVERY_REQUIRED のまま |

- probe の下では、正常系の test（positive ほか）が失敗する。gate を強制的に拒否させるので、これは予期どおり。
- P-G2・P-G3・P-G4 の下では、T-F7-2 と T-F7-3 が前提（1 回目の S7 の正常な進行）で失敗する。これも予期どおりで、2 回目からの拒否は P-G3second で確かめた。
- P-G3once と P-G3second は `globalThis` に lease の集合を置くので、boundary の B2P-ACC-50（src の禁止語）が失敗する。probe の実装の副作用で、検出の判定には使わない。

### 修正そのものの mutation（単独 4 件）

| ID | 変更 | 判定 | 根拠 |
| --- | --- | --- | --- |
| M-a1 | `refuseVmCreation` を通さずに拒否を返す | DETECTED（static のみ）: T-F7-5 | Gate 2〜4 は、到達できる状態では拒否しないので、動的な差は出ない。動的な検出は下の複合で行う |
| M-a2 | UNCONFIRMED を無視（常に CLEANUP_ONLY） | DETECTED（static のみ）: T-F7-5 | 同上 |
| M-a3 | 観測が読めないときを「なし」と扱う | DETECTED（static のみ）: T-F7-5 | 同上 |
| M-a4 | 常に RECOVERY_REQUIRED | DETECTED（static のみ）: T-F7-5 | 同上 |

### 複合 mutation（probe + 修正の弱め、8 件）

| ID | 対象 | 実測 | 判定 |
| --- | --- | --- | --- |
| P-G2+a1 | Gate 2 の拒否で縮めない | T-F7-1 FAIL: `vm_creation_binding:undefined: a refused S7 leaves EXECUTION`（実測 EXECUTION） | DETECTED（動的） |
| P-G3+a1 | Gate 3 | T-F7-1 FAIL: `published_config_mismatch`、EXECUTION | DETECTED（動的） |
| P-G4+a1 | Gate 4 | T-F7-1 FAIL: `lease_gate_mismatch`、EXECUTION | DETECTED（動的） |
| P-G3once+a1 | 拒否の後の再試行 | T-F7-1 FAIL: 1 回目の後の state が EXECUTION（再試行の前に検出） | DETECTED（動的） |
| P-G3second+a1 | UNCONFIRMED の後の拒否で縮めない | T-F7-2 FAIL: `unconfirmed=true, before=CLEANUP_ONLY` で実測 CLEANUP_ONLY（期待 RECOVERY_REQUIRED） | DETECTED（動的） |
| P-G3second+a2 | UNCONFIRMED を無視 | T-F7-2 FAIL: 同上 | DETECTED（動的） |
| P-G3second+a3 | 観測が読めないときを「なし」と扱う | T-F7-2 PASS（RECOVERY_REQUIRED のまま） | **EQUIVALENT**（動的。下の根拠）。static の T-F7-5 が検出 |
| P-G3+a4 | 常に RECOVERY_REQUIRED（過剰に安全） | T-F7-1 FAIL: `unconfirmed=false, before=EXECUTION` で実測 RECOVERY_REQUIRED（期待 CLEANUP_ONLY） | DETECTED（動的） |

- **P-G3second+a3 の等価の根拠:** `createVmPhaseBForTests` は、`stateOf(gate)` で `DRIVERS` から driver の状態を取る。`DRIVERS` への登録は、begin の中の `d.gate = g.transport; DRIVERS.set(d.gate, d);` だけで、`d.gate` はその時点で brand 済みの gate。`rvTransportObservations` は brand 済みの gate には配列を返す（`GATES.has`）。そのため `seen === undefined` の分岐には、driver の到達できる制御の流れでは入らない。この分岐は、将来の変更に備えた fail closed の規則として残した。

### 集計（実際の ID 37 件から数えた）

| 区分 | 件数 |
| --- | --- |
| DETECTED（動的） | 21（HD-0010 の 14、複合 7） |
| DETECTED（static のみ） | 5（M-G2a、M-a1〜M-a4） |
| EQUIVALENT | 5（M-G3a、M-G3b、M-G3c、M-F6+G3b、P-G3second+a3） |
| SURVIVED | 1（M-G2a+、Gate 2 について動的） |
| PROBE | 5（P-G2、P-G3、P-G4、P-G3once、P-G3second） |
| NOT_EXECUTED | 0 |

## 7. 回帰（実装の commit の直前、`/tmp/wp64/regress.sh a12reg`）

| Command | 終了コード | 結果（実測） |
| --- | --- | --- |
| `npm run typecheck` | 0 | OK（tsc。lint と build の script はない） |
| `npm test` | 0 | runner-controller ほか 1123 PASS / 0 FAIL / 0 SKIP、vitest 371 / 371、candidate-generator 55 / 55 |
| Stage 2B + boundary（`node --test test/stage2b-*.test.ts test/boundary.test.ts`） | 0 | 292 PASS（WP6-4A・WP6-4B1・HD-0010・HD-0012 の test を含む） |
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95; product=NOT_RUN; IDE=NOT_RUN` |
| `node --test tools/prep/check.test.mjs` | 0 | 136 PASS |
| `node --test tools/b2-entry/test/` | 0 | 155 PASS |
| `npm run test:b1` | 0 | 109 件（107 PASS、2 SKIP: Sandbox が socket の待ち受けを拒否する。baseline と同じ。NOT_RUN） |
| `git diff --check` | 0 | 問題なし |

- 環境: macOS（darwin）、zsh、Node.js v26.8.1、Kiro の Sandbox の中（外への network は拒否される）。
- 新しい FAIL はない。SKIP の 2 件は baseline と同じ（b1 の socket）。
- `npm test` は HD-0010 の 1118 件から 5 件増えた（T-F7-1〜T-F7-5）。

## 8. Authority Boundary

| 確認 | 結果（実測） |
| --- | --- |
| 変更した file | `git diff --name-only 5671252` が HD-0012、driver、driver の test だけ（本文書の前） |
| Policy | `prep-policy.json` の SHA-256 `24366323…701755`、`5671252` と同一 |
| pin 済みの test、boundary | `stage2b-entry-admission.test.ts`、`stage2b-refusal-boundary.test.ts`、`boundary.test.ts` が `5671252` と同一 |
| production flag | `graph.mjs` の HEAD と作業木の flag の一覧が同一（11 件） |
| export | driver の `export` は 7 のまま。package の entry は 236 のまま |
| 他の src | driver 以外の `packages/runner-controller/src` が `5671252` と同一 |
| import graph | index の closure 45、循環は既存の 2 つ |
| TEST の範囲 | boundary の R-D3（driver は package の entry から届かない）、R-D5（production・evidence・acceptance・measured の語がない、origin は TEST）、EV-1 / PX2 が PASS |

## 9. 未解決の指摘

| ID | 状態 | 内容 |
| --- | --- | --- |
| F-64B-7 | **修正済み（TEST の driver）** | `b728848`。production の driver は WP6-4B2-β で同じ規則にする（設計書 §4.3） |
| F-64B-9（新規） | 未解決（P3） | `createVmPhaseBForTests` の Gate 2〜4 以外の、permit の前の拒否（`not_published`、`ledger_intent_refused`）は lease を縮めない。HD-0012 の範囲（Gate 2〜4）の外なので変えていない。T-F7-2・T-F7-3 の diagnostic で、2 回目の S7 が `ledger_intent_refused` で拒否され、lease の状態は変わらないことを観測した（どちらも既に EXECUTION ではない場面）。どちらの拒否も permit の前で、create には届かない |
| F-64B-10（新規） | 情報 | `seen === undefined` の分岐は、今の driver の制御の流れでは到達しない（§6）。fail closed の規則として残した |
| F-64B-1〜F-64B-6、F-64B-8 | 変更なし | HD-0010 追補 §12 のとおり |
| N-B7、N-B8、N-B9 | 未解決 | 変更なし（設計書 §3） |
| WP6-4B2-β、HDR-02 案 A、HDR-03、HDR-33-P、HDR-35、HDR-22、HDR-28、HDR-07 | 未決 | 設計書 §1.2 |

## 10. WP6-4B2-α CLOSED の推奨

| 対象 | 推奨 |
| --- | --- |
| WP6-4B2-α | **GO を推奨**（独立監査で本文書と commit の差分を確かめた後）。条件: F-64B-9（P3）を開いたまま受け入れること |
| WP6-4B2-β、Production Authority、Production Execution | **NO-GO** |

- WP6-4B2-α を CLOSED にはしていない。最終の判断は独立監査が行う。
