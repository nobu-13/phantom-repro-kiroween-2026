# Stage 2B WP6-2 TEST-only run lease の実装報告（HD-0004）

- 状態: 実装済み・検証済み。独立レビュー待ち。
- 実行: NO-GO のまま（VM・Lima・guest・network・workload は NOT_RUN）。
- push・merge・PR: していない。

## 1. Commit

| 区分 | Commit |
| --- | --- |
| Human Decision Commit | `389be6d`（`decisions/HD-0004.md`、承認の記録を改変せずに転記） |
| Implementation Commit | `bc7106f` |
| Evidence / Report Commit | 本文書を含む commit（`git log -1 -- docs/design/core/stage2/stage2b-wp6-2-run-lease-implementation.md` で確認） |
| Baseline-Commit（HD-0004） | `5df97fe72c621b22ea110ede66363bf34d10904f` |

## 2. 変更した file（`bc7106f`、4 file、+749 / -0）

| File | 変更 | HD-0004 の許可 |
| --- | --- | --- |
| `packages/runner-controller/src/runtime-validation-lease.ts` | 新規 310 行 | 許可（新規） |
| `packages/runner-controller/src/runtime-validation-entry.ts` | +17 / -0 | 許可（lease の入口だけ） |
| `packages/runner-controller/test/stage2b-run-lease.test.ts` | 新規 392 行 | 許可（新規） |
| `packages/runner-controller/test/boundary.test.ts` | +30 / -0 | 許可（R-L1〜R-L8 だけ） |

Policy、pin 済みの test、production の flag と定数、その他の src は変更していない。

### 2.1 実装の要点

- lease module は葉の module。import は `runtime-validation-authorization.ts`、`run-registry.ts`、`host-clock.ts`、`lima-command.ts` の四つだけ。
- class と constructor を持たない。lease・permit・receipt は凍結した handle で、状態は module 内の WeakMap にだけある（N-P1-11 の教訓）。
- export: `LEASE_STEPS`、`issueTestRuntimeValidationLease`、`requestLeaseStep`、`completeLeaseStep`、`revokeLeaseExecution`、`markLeaseRecoveryRequired`、`leaseView`、`isTestLease`、`isProductionLease`、`isLeaseReceipt`。
- 発行の検査 I1〜I8: `grant_not_claimed`、`grant_already_leased`、`grant_identity_mismatch`、`grant_root_mismatch`、`lease_clock_invalid`、`registry_not_held` / `registry_run_mismatch`、`config_digest_invalid`、`trusted_key_grant_not_test`。加えて `lima_home_invalid`。
- 期限は `bindings.clock.epochMs + STAGE_2B_APPROVED_LIMITS.runBudgetMs`。grant の binding に `notAfterEpochMs` がないため（HDR-35、未解決）。
- 順序・同一性・一回限りの違反は CLEANUP_ONLY に縮める。lock の喪失と registry の run の不一致は RECOVERY_REQUIRED にし、cleanup も許さない。
- production の lease の発行者は存在しない。`PRODUCTION_LEASES` に書く箇所はない。entry は production の admission に `production_lease_not_implemented` を返す。
- `beginRuntimeValidationRun(admission, { grant, registry, reading })` は `acceptRuntimeValidation` の後に追加した。`stage2b-entry-admission.test.ts` の pin 済みの範囲（`admitRuntimeValidation(ctx` から `isAdmittedRuntimeValidation` まで）の外にあり、pin 済みの関数の間には何も挿入していない。
- `PrivateRunRegistry` は lock の保持と run の一致を確かめる sensor としてだけ使う。権限の根にはしていない。

## 3. LT1〜LT22 の結果

`stage2b-run-lease.test.ts` の 17 test、すべて pass。

| LT | Test | 結果 | 備考 |
| --- | --- | --- | --- |
| LT1 | LT1 | PASS | view に grant・registry・permit・receipt がない |
| LT2 / LT3 | LT2 / LT3 | PASS | admission は一回だけ消費、似せた admission は拒否 |
| LT4 | LT4 | PASS（**静的**） | production の admission は作れないため、production の分岐は静的な検査と R-L5 だけで確かめた |
| LT5 | LT5 | PASS（I8 は**静的**） | I1〜I7 は一つずつ壊して拒否を確認。`TRUSTED_OPERATION_KEYS` が空なので I8 の挙動は実行で確かめていない |
| LT6 | LT6 | PASS | S3〜S12 の正常な順で一段階に一つの receipt、S11 で閉じる |
| LT7 / LT8 | LT7 / LT8 | PASS | 段階の飛ばしと他の段階の receipt で CLEANUP_ONLY |
| LT9 / LT10 | LT9 / LT10 | PASS | receipt・permit・段階の要求はそれぞれ一回だけ |
| LT11 | LT11 | PASS | 他の run の receipt は拒否し、この lease を縮める |
| LT12 / LT13 | LT12 / LT13 | PASS | revoke 後は実行の段階を拒否、記録した VM だけを cleanup できる |
| LT14 | LT14 | PASS | VM 作成前の削除は target がなく、VM なしで閉じる |
| LT15 | LT15 | PASS | 期限切れで CLEANUP_ONLY |
| LT16 | LT16 | PASS | wall / monotonic の時計の逆行を拒否 |
| LT17 | LT17 | PASS | lock の喪失で RECOVERY_REQUIRED、cleanup も不可 |
| LT18 | LT18 | PASS | copy・Proxy・`Object.create`・手作りの handle は発行済みと見なされない |
| LT19 / LT21 | LT19 / LT21 | PASS | class がなく、export は固定の集合、production の lease を作る関数はない |
| LT20 | LT20 | PASS | RECOVERY_REQUIRED は終端、失敗した段階は仕様どおりに縮む |
| LT22 | LT22 | PASS | production の entry と pin 済みの admission の本体は不変 |

`boundary.test.ts`: R-L1〜R-L7 を一つの test で検査（pass）。R-L8 は `WRITING_TESTS` への一件の登録（`test/stage2b-run-lease.test.ts`、OS の一時 directory だけを使う）。

## 4. Mutation（LM1〜LM14、追加の LM15〜LM18）

変更してよい file は HD-0004 の条件どおり `runtime-validation-lease.ts` と `runtime-validation-entry.ts` の二つだけ。各 mutation の後に元へ戻し、SHA-256 が変更前（`/tmp/wp62-mut/before.sha`）と一致することを確認した。

| LM | 内容（設計 `stage2b-wp6-2-lease-architecture.md` §LM） | 検出した test | 結果 |
| --- | --- | --- | --- |
| LM1 | admission の消費を外す | LT2 | 検出 |
| LM2 | I1 を外す | LT5 | 検出 |
| LM3 | I4 を外す | LT5 | 検出 |
| LM4 | 順序の検査を外す | LT7、LT8 | 検出 |
| LM5 | receipt の使用済みの印を外す | LT9 | 検出 |
| LM6 | receipt の lease の照合を外す | LT11 | 検出 |
| LM7 | CLEANUP_ONLY で実行の段階を許す | LT12 | 検出 |
| LM8 | S10 の target の照合を外す | LT13 | 検出 |
| LM9 | 期限の検査を外す | LT15 | 検出 |
| LM10 | lock の喪失を CLEANUP_ONLY にする | LT17 | 検出 |
| LM11 | handle を class にして export する | LT19、R-L6 | 検出 |
| LM12 | entry の PRODUCTION の分岐で TEST の lease を出す | LT4（静的）、R-L5 | 検出 |
| LM13 | lease が entry を import する | R-L1、R-L2 | 検出 |
| LM14 | `leaseView` が grant を返す | LT1 | 検出 |
| LM15〜LM18 | 追加の mutation（設計の表の外） | — | 4 件とも検出 |

制約: LM15〜LM18 の個々の内容と検出した test は、作業中の記録に残っていない。結果（4 件とも検出）だけを記録する。必要な LM1〜LM14 の判定には使っていない。再現が必要なら、内容を決めて改めて実行する。

## 5. 回帰の結果

環境: macOS（darwin）、Kiro Sandbox、作業 tree は `bc7106f` と同じ内容。log は `/tmp/wp62-post-*.log`（commit していない）。

| Command | 終了 | 結果 | Baseline（`5df97fe`） |
| --- | --- | --- | --- |
| `npm run typecheck` | 0 | error なし | 0 |
| `npm test` | 0 | 1017 / 371 / 55 pass、fail 0 | 999 / 371 / 55 |
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95; product=NOT_RUN; IDE=NOT_RUN` | 95 |
| `node --test tools/prep/check.test.mjs` | 0 | 136 pass | 136 |
| `node --test tools/b2-entry/test/` | 0 | 155 pass | 155 |
| `npm run test:b1` | 0 | 107 pass、2 **skipped** | 107 pass、2 skipped |
| `git diff --check` | 0 | 問題なし | — |

- `npm test` の増分 +18 は、新しい lease の test 17 件と boundary の test 1 件。
- b1 の 2 件の skip は、Kiro Sandbox が socket を listen できないため。pass ではなく skip として扱う。

## 6. Policy / Pin / Boundary の監査

| 項目 | 結果 |
| --- | --- |
| `prep-policy.json` の SHA-256 | `24366323ad6cbc0e47102ae1cd47e3c1dd281b47b93a8c4e433d5e3bff701755`（不変） |
| `stage2b-entry-admission.test.ts` | `7183ddaff9cf27b96b3cc38ec73b1fa8e79f2ee7b15c3916e2254a3257a6a1c3`（不変） |
| `stage2b-refusal-boundary.test.ts` | `0bb18d1aef90a59de20dcba1385dba945584a4d33f1629e66d5c0df5597a7a88`（不変） |
| import の循環 | 既存の `runtime-validation-acceptance ↔ runtime-validation-entry` だけ。新しい循環なし |
| index の閉包 | 45 module。lease は index から到達しない |
| lease の閉包 | 24 module。禁止 module なし |
| lease を import する module | entry だけ |
| index の export | 224（不変） |
| production の定数と flag | 不変 |
| src の禁止 token（`process.` など） | lease module に含まない |

## 7. 未解決の指摘

| ID | 重さ | 内容 |
| --- | --- | --- |
| N-P1-12 | P1 | HDR-33 の限界（Human が受け入れた）。TEST の lease は grant の直接の claim と issue でも得られ、呼び出し元は静的な規則（R-L4）でしか制限されていない。**production の権限の出所が証明されたとは報告しない。** |
| N-P1-13 / HDR-35 | P1 | grant の binding に `notAfterEpochMs` がなく、期限は lease の発行時の時計と run の予算から求めている。 |
| HDR-21 | — | cleanup の猶予時間がない。 |
| HDR-31 | P0（実行） | layout の P0。実行の前に解決が必要。 |
| N-P2-4、N-P2-5 | P2 | 既存の指摘、変更なし。 |
| N-P1-14B | P1 | 既存の指摘、変更なし。 |

## 8. 未実証の項目（成功として扱わない）

- I8（`trusted_key_grant_not_test`）の挙動: `TRUSTED_OPERATION_KEYS` が空なので実行で確かめていない。静的な検査だけ。
- production の admission の経路（LT4、LM12）: production の admission を作れないので静的な検査だけ。
- permit と receipt は、WP6-2 では効果（VM の作成など）に接続していない（R-L7）。効果の側の強制は未実証。
- LM15〜LM18 の内容（§4 の制約）。
- VM・Lima・guest・network・workload: NOT_RUN。

## 9. 推奨

| 対象 | 推奨 |
| --- | --- |
| WP6-2 TEST-only run lease | 独立レビューの後に **GO**（条件: §7 の指摘を受け入れたまま、N-P1-12 を開いたままにする） |
| production の lease | **NO-GO**（発行者がなく、権限の出所が証明されていない） |
| WP6-3 以降 | **NO-GO**（未承認） |
| 実行 | **NO-GO**（HDR-31 P0 などが未解決） |
