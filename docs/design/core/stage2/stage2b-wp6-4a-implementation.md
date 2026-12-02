# Stage 2B WP6-4A 実装報告（HD-0007、TEST-only、A1〜A4 + C1）

- 状態: 実装済み・検証済み。独立レビュー待ち。
- 実行: NO-GO のまま。Lima・VM・guest・network・実 OS process は NOT_RUN。
- 行っていないこと: production の authority の発行、approved adapter の登録、OS primitive の release、本物の transport への接続、Policy・pin 済みの test・`index.ts`・production flag の変更、push・merge・PR。
- 設計の基準: `decisions/HD-0006.md`（設計の確定）、`decisions/HD-0007.md`（実装の承認）。

## 1. Commit

| 区分 | Commit |
| --- | --- |
| Human Decision | `131a0f8`（HD-0007 の単独 commit。HEAD に含まれることを確かめてから実装を始めた） |
| A1 | `2cf131d` |
| A2 | `3c9d1df` |
| A3 | `25fd280` |
| A4 + C1 | `b87c831` |
| Evidence / Report | 本文書の commit |
| Baseline | `f715a8e7b60d4090f9eacd550ef09afd7ce039a3` |

## 2. 変更した file（HD-0007 §2 の 14 file だけ）

| 区分 | File | Sub |
| --- | --- | --- |
| Source | `src/runtime-validation-lease.ts` | A1 |
| Source | `src/lima-host-checks.ts`（`hostFileIdentity`、`ancestorDirectoryRules`） | A2 |
| Source | `src/runtime-validation-readiness.ts`（binding の発行、C1） | A2、C1 |
| Source | `src/testing/readiness-evidence-for-tests.ts` | A2 |
| Source | `src/runtime-validation-host-binding.ts`（新規） | A2 |
| Source | `src/runtime-validation-entry.ts`（admission と lease の引き継ぎ、`checkPhaseBHostBinding`、`leaseHostBindingView`、S7 での writer と lease の照合） | A2、A3、A4 |
| Source | `src/runtime-validation-rv-transport.ts`（新規） | A3 |
| Source | `src/runtime-validation-config-writer.ts` | A4 |
| Test | `test/stage2b-lease-effects.test.ts`（新規、11 件） | A1 |
| Test | `test/stage2b-host-binding.test.ts`（新規、14 件） | A2、A4 |
| Test | `test/stage2b-rv-transport.test.ts`（新規、9 件） | A3 |
| Test | `test/stage2b-config-writer-lease.test.ts`（新規、6 件） | A4 |
| Test | `test/stage2b-run-lease.test.ts`（LT19 / LT21 の export の一覧と、LT24 の S7/S10 の期待だけ） | A1 |
| Test | `test/boundary.test.ts` | A1〜A4 |

- これ以外の src の SHA-256 は baseline と一致する。対象: lima-backend、transport-authority、transport-authority-view、async-process-transport、process-transport、execution-gate、trusted-capabilities、各 orchestrator、controller、index、authorization、precheck、run-registry、ownership-journal、vm-config-writer。
- 変更した test は上の 6 file だけ（`git diff --name-only f715a8e` と追跡外の file で確かめた）。

## 3. 実装の要点

### A1: lease の effect の計画と R1〜R5
- `LEASE_EFFECT_PLAN` は HD-0006 の順序どおり。
  - S3: transport_open
  - S4: version → list
  - S5: writer_open
  - S6: config_publish
  - S7: list → create
  - S8: start → list
  - S9: なし
  - S10: list → delete → list
  - S11、S12: なし
- `consumeLeaseEffect` が使う effect slot は、permit の発行や完了とは別の単一使用の単位。
- 呼び出しのたびに確かめること:
  - permit がこの lease のもので、まだ未完了であること
  - lease の state（RECOVERY_REQUIRED、CLOSED、CLEANUP_ONLY での実行の段階）
  - registry の sensor（run の同一性と lock）
  - 時計（発行済みの reading であること、逆行しないこと）と、実行の段階の期限
  - 計画の次の slot であること
  - VM の effect では、記録した cleanup target と一致すること
- 違反は CLEANUP_ONLY に縮める。lock の喪失や別の run は RECOVERY_REQUIRED にする。
- R1〜R5:
  - R1: S7 が未完了の間、S10 を `vm_creation_in_flight` で拒否する（何も消費しない）。
  - R3: S10 の FAILED と UNKNOWN、S11 の UNKNOWN は RECOVERY_REQUIRED。
  - R4: S10 を要求した後の実行の段階は `vm_deletion_started`。
  - R5（防御）: S10 を要求した後に S7 の完了が来たら RECOVERY_REQUIRED。
  - outcome に UNKNOWN を加えた。実行の段階の UNKNOWN は縮小。S7 の FAILED と UNKNOWN は target を残すので、S10 SUCCEEDED が必須のまま。
- lease の import は四つのまま。

### A2: PhaseAHostBinding と Phase B の照合
- **発行:** readiness だけが発行する。module-private の `HOST_BINDINGS` と `EVIDENCE_BINDINGS`（どちらも WeakMap）を持ち、handle は凍結した `{ hostBinding: 'PHASE_A' }`。
- **VERIFIER の発行条件:**
  - `collectPreflightEvidence` の中で、limaHost があり、項目 7、8、10、11、13 が VERIFIED、grant が発行済み、構成の digest がある。
  - 祖先の directory の規則に違反がない。
  - verifier の前の identity、digest の前の identity、digest の後の identity がすべて一致する。
  - Lima の pin がない（HDR-07）ので、**今は発行されない**。
- **TEST の binding:** src/testing から、test の file に対して発行する。
- **admission:** pin 済みの範囲の外にある `admit()` が、origin、run、digest、Lima home、grant の nonce を照合して引き継ぐ。一つの binding は一度だけ admission に使える。production admission では binding が必須。
- **lease:** `beginRuntimeValidationRun` で lease が binding を引き継ぐ。
- **Phase B:** `checkPhaseBHostBinding(lease, backend, stage, writer)` が `runtime-validation-host-binding.ts` を呼ぶ。
  - S4: CLI と image の identity と digest、Lima home の identity、祖先の directory
  - S7: image の identity と digest、writer
  - S10: CLI と Lima home の identity
  - 全段階で、backend の provenance（path、configDir、構成の digest、VERIFIER なら read-only host checks）を照合する。
  - 一つの lease に一つの backend、一つの backend に一つの lease。
  - 不一致: S4 と S7 は CLEANUP_ONLY、S10 は RECOVERY_REQUIRED。
- **変えていないもの:** readiness は backend を import しない。`checkVmCreationBinding` の本文と pin 済みの範囲（hash で比較）。
- **TOCTOU:** identity と digest を照合しても、同じ user による、照合から path での使用までの間の差し替えは防げない（解決したとは主張しない）。

### A3: TEST-only の RvLimaTransport
- **構築:** module-private の construct token を持つ。factory は `forTestLease` の一つだけで、production の factory はない。
- **開く条件:** TEST lease、host binding がある、context が binding の CLI path と Lima home に一致、内側の transport が **TEST_DOUBLE だけ**（REAL_WITH_TEST_ADAPTER、Proxy、copy、未登録は拒否）、S3 の transport_open slot を一回だけ消費、一つの lease に一つの gate。
- **command ごとの確認:** 次の effect slot、`commandMatchesContext`、VM、configDir。通ったものだけを内側の fake に渡す。
- gate には transport の authority がないので、どの backend も受け付けない。新しい authority の値も作っていない。
- TEST_DOUBLE の印は、OS の effect がないことの証明ではない。内側の fake を持つ者は直接呼べる（TG6）。

### A4: config writer と lease の束縛
- `bindConfigWriterToLease`: factory が開いた writer だけを対象に、S5 の writer_open slot を消費して束縛する。一つの lease に一つの writer、一つの writer に一つの lease。APPROVED の writer は TEST lease に束縛しない。
- `bindPublishPermit` と、束縛した writer の `write`: S6 の config_publish slot を **write の時点で**消費し、一回だけ書く。
- `configWriterLeaseIs`: S7 で entry が照合する。
- 束縛していない writer と production の factory の動作は変えていない。

### C1
- `PREFLIGHT_ITEMS` の lima_binary、guest_image、lima_home、vm_limit、network_isolation_configured の説明文を Phase A の verifier に合わせた。
- 項目名、項目数、順序、GO の条件は変えていない（PT11 と pin 済みの test が pass）。

## 4. Test の結果（すべて PASS）

| ID | Test | 結果 |
| --- | --- | --- |
| LE1〜LE10 | stage2b-lease-effects | PASS（LE9 = R5 は静的な確認だけ） |
| 追加条件 1（S3 permit と effect slot の独立性） | LE3b、TG4b | PASS |
| HB1〜HB13 と正常系 | stage2b-host-binding | PASS（HB4 = production の binding がないことの拒否は静的な確認だけ。VERIFIER の発行は条件の静的な確認だけで、作られないことは実行で確かめた） |
| TG1〜TG7 と正常系 | stage2b-rv-transport | PASS（REAL_GATED の拒否は静的。TG6 は TEST の証明の限界を明示する test） |
| 追加条件 2（安全な injected fake と production effect の非接続） | TG5、TG7、R-B3 | PASS |
| CW1〜CW5 と正常系 | stage2b-config-writer-lease | PASS（CW3 の APPROVED の除外は静的な確認だけ） |
| R-B1〜R-B10 | boundary の新しい 2 件 | PASS（R-B6 は「B2 module が WP6-4A を名指さない」の静的な確認。SHA-256 の一致は §7 の監査） |
| LT1〜LT25 | stage2b-run-lease | PASS（変更は LT19 / LT21 と LT24 だけ） |

## 5. Mutation の結果

一時的な変更は §2 の Source だけ。各回の後に元へ戻し、SHA-256 の一致を確かめた（全件 restored）。

| 群 | ID | 結果 |
| --- | --- | --- |
| A1 | M-LE1〜M-LE6、追加の M-LE7（R5） | 全件検出。M-LE7 は LE9 の静的な確認だけで検出 |
| WP6-2 の回帰 | FM1〜FM8（元の pattern で再実行） | 全件検出 |
| WP6-2 の回帰 | LM1〜LM14（**設計の表から作り直した mutation**。元の script は残っていない） | 全件検出。LM11 と LM13 は boundary、LM12 は LT4 の静的な確認で検出 |
| WP6-2 | LM15〜LM18 | **再現できない**（内容の記録がない）。実行しておらず、成功とも報告しない |
| A2 | M-HB1〜M-HB8、追加の M-HB9〜M-HB12 | 全件検出。M-HB6 は HB4 の静的な確認、M-HB8 は boundary だけで検出 |
| A3 | M-TG1〜M-TG4、追加の M-TG5〜M-TG8 | 全件検出 |
| A4 | M-CW1、M-CW2、追加の M-CW3〜M-CW7 | 全件検出。M-CW2 は 1 回目には**すり抜けた**ので、CW4 に「二度目の write は writer 自身が拒否し、lease は EXECUTION のまま」を加え、再実行で検出した。M-CW3 は CW3 の静的な確認で検出 |

log は `/tmp/wp64/a1-mut.txt`〜`/tmp/wp64/a4-mut.txt`（commit していない）。

## 6. 回帰

環境: macOS（darwin）、Node v26.8.1、Kiro Sandbox。log は `/tmp/wp64/<sub>/`（commit していない）。

| Sub | typecheck | npm test | check | check.test | b2-entry | b1 | diff --check |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | 0 | 0（1048 / 371 / 55） | 0（95） | 0（136） | 0（155） | 0（107 pass、2 skip） | 0 |
| A2 | 0 | **1**（1063 pass、vitest 2 件 fail）→ 再実行で 0（1063 / 371 / 55） | 0 | 0 | 0 | 0 | 0 |
| A3 | 0 | 0（1073 / 371 / 55） | 0 | 0 | 0 | 0 | 0 |
| A4 + C1（最終） | 0 | 0（1079 / 371 / 55） | 0（95） | 0（136） | 0（155） | 0（107 pass、2 skip） | 0 |

- b1 の 2 件の skip は、Kiro Sandbox が socket を listen できないため。pass として数えていない。
- A2 の vitest の失敗は `apps/studio/test/renderer/target.test.tsx` の 2 件（5 秒の timeout と、入力文字の混ざり）。WP6-4A は `apps/` を変更していない。単独で再実行すると 371 / 371 で pass し、npm test 全体の再実行も終了コード 0 だった。
- **手順の不備:** A2 の commit（`3c9d1df`）は、この失敗に気づく前に作った（F-64-1）。

## 7. 監査

| 項目 | 結果 |
| --- | --- |
| Policy の SHA-256 | `24366323…701755`（不変） |
| Pinned Test | `stage2b-entry-admission` と `stage2b-refusal-boundary` の hash は不変で、両方 pass。pin 済みの範囲と `checkVmCreationBinding` の本文は baseline と同じ（範囲の hash で比較） |
| Production Flag | `*_ENABLED`、`*_AUTHORIZED`、`*_AVAILABLE`、`*_ACCEPTED`、`*_BOUND` の 11 個が不変 |
| B2 gate の不変性 | B2 と共有の module の SHA-256 が baseline と一致。`EXECUTION_OPERATION = 'B2_SMOKE_1VM'`、`REAL_EXECUTION_ENABLED = false`、`productionExecutionCapabilities` は拒否、b2-entry の 155 件が pass |
| Package entry の export | 233 → **235**（`hostFileIdentity` と `ancestorDirectoryRules` が lima-host-checks の `export *` を通して増えた。C2 は対象外なので index は変えていない） |
| Import graph と循環 | 循環は baseline と同じ 2 つだけ。index の閉包は 45 module のまま。新しい module はどれも index から到達しない |
| Lease の葉 | import は四つのまま。実行時の閉包は 24 module（不変） |
| Phase A の read-only | readiness の実行時の閉包に、lima-backend、host-binding、rv-transport、config writer、transport の module がない（R-A1〜R-A3、R-B7） |
| TEST と PRODUCTION の分離 | production の lease、production の factory、REAL_GATED の受け入れはない。binding の origin が TEST と VERIFIER を区別する。APPROVED の writer は TEST lease に束縛しない |
| 新しい export と boundary | lease: `consumeLeaseEffect`、`LEASE_EFFECT_PLAN`（と型）。entry: `checkPhaseBHostBinding`、`leaseHostBindingView`。factory: 3 つの関数。どれも index から到達しない（R-B2） |

boundary の規則の変更（報告事項）:
- limactl を名指してよい file に `runtime-validation-host-binding.ts` と `runtime-validation-rv-transport.ts` を加えた。どちらも provenance や context の `limactlPath` を読むだけ。
- R-L2: lease を import してよい module に rv-transport と factory を加えた。
- entry が factory から import してよい名前に `configWriterLeaseIs` を加えた。
- `WRITING_TESTS` に 3 件を加えた。

## 8. 未解決の指摘

| ID | 重さ | 内容 |
| --- | --- | --- |
| F-64-1（新規） | 手順 | A2 の commit が、npm test の終了コード 1（vitest の flaky と見られる 2 件）を確かめる前に作られた。再実行は 0 で、以後の sub は終了コードを確かめてから commit した |
| F-64-2（新規） | P2 | `beginRuntimeValidationRun` は、lease の発行の結果を受け取るために、発行の呼び出しを即時関数で包んだ。LT4（変更禁止）は文字列 `return issueTestRuntimeValidationLease(` の位置で順序を確かめており、この構造でもその順序（消費 → production の拒否 → TEST の発行）は保たれる。レビューでの確認を依頼する |
| F-64-3（新規） | 情報 | RV と CW の test は、VM の socket の path 長のために、`/private/tmp` に新しい空の mkdtemp directory（`prl-XXXXXX`、指定の `prv2b` の形ではない）を作り、test の後に消す |
| F-64-4（新規） | 情報 | VERIFIER の binding の取得では image を一度多く読む（digest）。production の image では時間がかかる |
| O-1 | P1 | TOCTOU の窓（path での起動）。同じ user による差し替えは防げない |
| O-2 | P1 | TG6: wrapper の検査は TEST の証明だけ。production の effect には、実際に command を発行する object の中での permit の強制が要る（HDR-02 案 A、HDR-03） |
| O-7 | P1 | backend は S7 の `createTrialVm` の中で構成を書く。WP6-4A の S6 での公開とは合わないので、WP6-4B で `lima-backend` の変更が要る |
| O-8 | P1 | 将来の driver が `checkVmCreationBinding` と `checkPhaseBHostBinding` の両方を呼ぶことは、driver ができるまで静的に強制できない |
| O-9 | P2 | test adapter と TEST_DOUBLE の印は登録だけで付く（前からある問題）。WP6-4A は内側を TEST_DOUBLE に限り、boundary（R-B3）で injected fake 以外を名指さないことを固定した |
| writer と run | P2 | writer の束縛の directory と lease の host binding の configDir の一致は、S7 での間接的な照合（backend の configDir と binding、backend が使う writer、writer と lease）による。factory 自身は host binding を見ない |
| 既存 | — | HDR-07（Lima の pin）、HDR-31 P0、HDR-35、HDR-21、N-P1-12、F-63-1〜F-63-7（F-63-1 は TEST の範囲で解消。production では O-2、O-7、O-8 が残る） |

## 9. 推奨

| 対象 | 推奨 |
| --- | --- |
| WP6-4A（TEST-only、A1〜A4 + C1） | 独立レビューの後に **GO**（F-64-2 の確認、§8 の指摘を開いたまま） |
| production の authority、production の effect への接続、WP6-4B 以降、実行 | **NO-GO** |
