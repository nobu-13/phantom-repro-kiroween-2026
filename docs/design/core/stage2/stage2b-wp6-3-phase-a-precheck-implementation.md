# Stage 2B WP6-3 Phase A readiness と権限を与えない host precheck の実装報告（HD-0005）

- 状態: 実装済み・検証済み。独立レビュー待ち。
- 実行: NO-GO のまま。Lima・VM・guest・network・実 OS process は NOT_RUN。production の lease・鍵の登録・push・merge・PR は行っていない。
- 設計の入力: `stage2b-wp6-0-authority-policy-design.md` §5.1〜§5.3（HDR-01 Phase A、PRECHECK）、`decisions/HD-0005.md`。

## 1. Commit

| 区分 | Commit |
| --- | --- |
| Human Decision Commit | `28a6766`（`decisions/HD-0005.md`、承認を改変せずに転記、単独の commit） |
| Implementation Commit | `5073ba6`（9 file、+807 / -74） |
| Evidence / Report Commit | 本文書の commit（`git log -1 -- docs/design/core/stage2/stage2b-wp6-3-phase-a-precheck-implementation.md`） |
| Baseline-Commit | `521587c3a84a0a688164285f13dc0da09147d7ea` |

承認の commit が HEAD に含まれることを確かめてから実装を始めた。

Policy の解釈（HD-0005 §2）:
- 根拠は `runtime_validation_gate_wiring`、`runtime_validation_unit_tests`、`runtime_validation_entry_code`。
- `runner_controller_integration` の例外（`packages/runner-controller/**` の RUNTIME_VALIDATION_1VM の entry と非実行の test）の範囲内にある。
- 矛盾は見つからなかった。

## 2. 変更した file（すべて HD-0005 §3 の範囲）

| File | 変更 |
| --- | --- |
| `src/runtime-validation-readiness.ts` | `lima-backend.ts` と `runtime-validation-config-writer.ts` の import を削除。Phase A の検査を追加し、項目 7、8、10、11、13 を置き換えた（§3） |
| `src/lima-host-checks.ts` | readiness と precheck が共有する Phase A の read-only な検査を追加（`LIMA_BINARY_SHA256_PIN = undefined` を含む） |
| `src/runtime-validation-precheck.ts` | 新規。権限を与えない read-only の葉 |
| `test/stage2b-phase-a-readiness.test.ts` | 新規、9 件 |
| `test/stage2b-host-precheck.test.ts` | 新規、7 件 |
| `test/boundary.test.ts` | R-A1〜R-A4、R-P1〜R-P6 を追加。`WRITING_TESTS` に 2 件を追加。config writer の factory を import できる module を entry だけに狭めた（規則を厳しくした） |
| `test/stage2b-async-binding.test.ts` | 互換のための最小限の修正（§4） |
| `test/stage2b-identity-binding.test.ts` | 同上 |
| `test/stage2b-config-writer.test.ts` | 同上 |

- `stage2b-final-gate.test.ts`、`stage2b-authority-closure.test.ts`、`stage2b-acceptance.test.ts` は変更しなくても pass したので、変更していない。
- `stage2b-readiness.test.ts`（範囲外）の read-only の検査は、`checkPrivateRuntimeRoot` の後ろの `readdirSync` が 2 回であることを数える。追加した code を `checkPrivateRuntimeRoot` の前に置いたので、この test は変更せずに pass する。

## 3. 実装

### 3.1 Phase A readiness（HDR-01）

- readiness は Lima backend、transport、config writer を import しない。`PreflightContext.backend` と各 verifier の `backend` 引数は残したが、読まない（pin 済みの test との互換）。
- 新しい任意の field `PreflightContext.limaHost?: { limaCliPath, imagePath }` を追加した。operator が与える path で、権限ではない。どの値も file system の上で検査し直す。
  - field がなければ、項目 7、8、11、13 の basis は pin 済みの `no Lima backend` のまま。項目 10 は `no_lima_backend` の規則で NOT_VERIFIED になる。
- field 名は `limactlPath` ではなく `limaCliPath` にした。src の禁止 token `limactl` は、決められた Lima の file だけが使えるため。

| # | 項目 | WP6-3 の前 | Phase A（WP6-3） | 不足した時 |
| --- | --- | --- | --- | --- |
| 7 | lima_binary | REAL_GATED の backend、RUN preflight、CLI の再検査 | limactl の path、所有者、mode、link、SHA-256 と pin の一致 | pin がない（HDR-07）ので常に `lima_binary_pin_absent` |
| 8 | guest_image | backend の image、pin、署名値 | `limaHost.imagePath` の mode、link、`.img`、SHA-256 と承認済み pin（`GUEST_IMAGE_ARTIFACT`）の一致、署名値の一致 | NOT_VERIFIED |
| 10 | lima_home | `checkPrivateRuntimeRoot` と、backend が同じ Lima home を使うこと | `checkPrivateRuntimeRoot` だけ（指定の path、所有者、0700、instance がない） | `no_lima_backend` |
| 11 | vm_limit | 定数と RUN preflight | 定数（1 VM、1 trial）と、Lima home に VM 名の entry がないこと（readdir） | NOT_VERIFIED |
| 13 | network_isolation_configured | backend の束縛、再描画、REAL_GATED、APPROVED の writer | 描画する構成（書かない）に、分離の各行がちょうど 1 回あること。その digest を evidence と admission に載せる | NOT_VERIFIED、digest は `''` |

- GO の判定（15 項目すべてがちょうど 1 回 VERIFIED）は変えていない。
- 変えていないもの: `PREFLIGHT_ITEMS`、`collectPreflightEvidence`、`evaluateReadiness`、`issue('VERIFIER'` と `ISSUED_EVIDENCE.add(` の数（各 1）。

### 3.2 Phase B に移した事実

| 事実 | 今それを強制している場所 |
| --- | --- |
| backend の構成の束縛が admission の digest と一致すること | `checkVmCreationBinding`（既存）: `vm_config_not_bound_to_admission`、`config_binding_not_issued` |
| production admission での APPROVED の writer と REAL_GATED の transport | `checkVmCreationBinding`（既存）: `config_writer_not_approved`、`backend_not_real_transport`（`stage2b-async-binding.test.ts` で静的に確認） |
| run の backend が、検査した limactl と Lima home を使うこと | **どこにもない**（F-63-1） |
| RUN preflight（Lima 2.2.1 の version 行、limactl list） | backend の run の preflight（既存、変更なし）。readiness の条件ではなくなった |

### 3.3 Host precheck（`runtime-validation-precheck.ts`）

- `precheckRuntimeValidationHost(ctx)` は承認済みの pin だけを使う。
- `precheckRuntimeValidationHostCore(ctx, env)` は環境（pin、Node archive の判定、Lima home の指定、上限）を受ける。module の承認済みの環境以外は、結果に `environment: 'SYNTHETIC'` と記す。
- 対象は node_archive、lima_binary、guest_image、lima_home、vm_limit、network_isolation_configured。
- 結果: `{ kind: 'HOST_PRECHECK', status: 'PRECHECK_PASSED' | 'PRECHECK_FAILED', environment, authorizes: 'NOTHING', items }`。すべて凍結した plain object。
- 権限を与えない:
  - `ISSUED_EVIDENCE` に入らないので、`evaluateReadiness` は `evidence_not_issued` で拒否し、admission も拒否する。
  - どの src module も precheck を import せず、結果の型も使わない（R-P3、R-P6）。
  - package entry から到達せず、export もされない。
- 行わないこと:
  - node: module を import しない。file の読み取りはすべて `lima-host-checks.ts` を通す（lstat、realpath、readdir、読み取り専用の open）。何も書かない。
  - Lima、VM、guest、network、registry、private root には触れない。private_root は precheck の項目ではない。
- HDR-07 により、承認済みの環境では lima_binary が VERIFIED にならないので、結果は常に PRECHECK_FAILED になる。

## 4. 既存の test の互換のための修正（HD-0005 §3）

| File | 修正 | 安全性の検査の扱い |
| --- | --- | --- |
| `stage2b-async-binding.test.ts` | test backend の項目 7、8、11、13 の basis の期待を `no Lima backend` にし、NOT_VERIFIED の assert を追加 | test backend が VERIFIED にならないことは残した |
| 同上 | readiness の中の real-transport と APPROVED-writer の行の静的な検査を、`checkVmCreationBinding` の同じ二つの規則の静的な検査に置き換えた。readiness が writer や transport を名指さないことも追加 | 規則は消さず、強制される場所（VM の作成時）で検査する |
| `stage2b-identity-binding.test.ts` | basis の期待 3 か所を `no Lima backend` にし、NOT_VERIFIED を追加 | 束縛がない backend は `checkVmCreationBinding` の `config_binding_not_issued` で拒否される（同じ test の後半、変更なし） |
| `stage2b-config-writer.test.ts` | basis の期待 1 か所を `no Lima backend` にし、NOT_VERIFIED を追加 | test writer が production の evidence にならないことは残した |

削除・緩和・skip にした検査はない。

## 5. PT1〜PT12 の結果（すべて PASS）

| PT | Test | 結果 | 備考 |
| --- | --- | --- | --- |
| PT1 | host-precheck PT1 | PASS | 合成の pin と一時 file で PRECHECK_PASSED（environment SYNTHETIC）。一つずつ壊すと、その項目だけが失敗する。入力がない、例外が出る場合は fail closed |
| PT2 | host-precheck PT2 | PASS | `evaluateReadiness` は `evidence_not_issued` で NO_GO（`allowTestOrigin` でも同じ）。似せた object、Proxy、copy も同じ |
| PT3 | host-precheck PT3 | PASS | admission、`beginRuntimeValidationRun`（`admission_absent`）、TEST の lease の発行（`grant_not_claimed`）がすべて拒否する。発行者の名前は module にない（静的） |
| PT4 | phase-a PT4、host-precheck PT4 | PASS | pin がないので `lima_binary_pin_absent`。readiness でも、承認済みの precheck（PRECHECK_FAILED）でも同じ |
| PT5 | phase-a PT5、host-precheck PT5 / PT6 | PASS（所有者は**静的**） | path、名前、なし、link、link の directory、mode 0o722 / 0o600、digest、不正な pin。所有者の規則は、別の user の file を作れないので、変更していない branch の静的な確認だけ |
| PT6 | phase-a PT6、host-precheck PT5 / PT6 | PASS（署名値の branch は**静的**） | 合成の pin で一致、承認済みの pin で不一致、不正な pin、なし、`.img` でない、mode、link。承認済みの digest を持つ file がないので、署名値の比較は静的な確認だけ |
| PT7 | phase-a PT7、host-precheck PT7 / PT8 | PASS | 指定の path でない、instance がある、想定外の entry、mode 0755、link、なし、repository と重なる、不正な path |
| PT8 | phase-a PT8、host-precheck PT7 / PT8 | PASS | 1 VM、1 trial の定数。上限 2 で失敗、残った VM があれば失敗、Lima home がなければ失敗（VM がない証拠にしない） |
| PT9 | phase-a PT9、host-precheck PT9 | PASS | 分離の行がない、key が重複する、値が違う、描画できない。readiness で VERIFIED になった時だけ digest を載せる。precheck は何も書かない |
| PT10 | phase-a PT10、boundary R-A1〜R-A3 | PASS | 読むと例外を出す backend と writer を与えても結果は同じ。readiness の import に backend、transport、writer、実行の module がない |
| PT11 | phase-a PT11 と、pin 済みの 2 件（変更なし、pass） | PASS | 15 項目の順序、`no Lima backend` の basis、発行の経路の数、`backend` の field |
| PT12 | phase-a PT12 | PASS | Phase A の事実がそろっても NO_GO。`TRUSTED_OPERATION_KEYS` が空、`EVIDENCE_WRITER_AVAILABLE` が false、pin がない。trusted_key、trusted_clock、lima_binary、resource_controls、workload、evidence がそれぞれ blocking |

## 6. Mutation（PM1〜PM8 と追加分）

- 一時的に変えたのは、§3 で承認された 3 つの source file だけ。
- 各 mutation の後に 3 file を戻し、SHA-256 が変更前（`/tmp/wp63/mut/before.sha`）と一致することを確かめた（すべて restored）。
- 対象の test: `stage2b-phase-a-readiness`、`stage2b-host-precheck`、`boundary`。

| ID | Mutation | 失敗した test | 結果 |
| --- | --- | --- | --- |
| PM1 | readiness が `kind: 'HOST_PRECHECK'` を発行済みの evidence として受け入れる | PT2、boundary R-P6 | 検出 |
| PM2 | pin がないことを成功として扱う | PT4、PT4 (precheck)、PT12 | 検出 |
| PM3 | CLI の digest の不一致を成功として扱う | PT1、PT5 | 検出 |
| PM4 | image の digest の不一致を成功として扱う | PT1、PT4 (precheck)、PT5 / PT6 (precheck)、PT6 | 検出 |
| PM5 | precheck の Lima home の entry の検査を無視する | PT7 / PT8 (precheck) | 検出 |
| PM5b | instance を想定外の entry として扱う | PT7、PT7 / PT8 (precheck) | 検出 |
| PM6 | 上限の検査を `maxVms > 2` に緩める | PT1、PT7 / PT8 (precheck)、PT8 | 検出 |
| PM6b | 残った VM を無視する | PT7 / PT8 (precheck)、PT8 | 検出 |
| PM7 | 分離の key の重複を無視する | PT9 | 検出 |
| PM7b | 分離の行がないことを無視する | PT9 | 検出 |
| PM8 | readiness に `lima-backend` の import と使用を戻す | PT10、boundary R-A | 検出 |
| PM9 | 合成の環境を APPROVED と記す | PT1、PT4 (precheck) | 検出 |
| PM10 | readiness の項目 13 が分離の規則を無視する | PT9（2 回目） | 検出 |
| PM11 | 一つの項目の成功で PRECHECK_PASSED にする | PT1、PT4 (precheck) | 検出 |
| PM12 | Lima host context がない時の lima_home の規則を外す | PT7 | 検出 |

PM10 は 1 回目には**検出されなかった**。
- 原因: PT9 が、描画できない構成について evidence の digest が `''` であることしか確かめていなかった。digest は検査の結果からも `''` になるので、規則を無視しても区別できなかった。
- 対応: verifier の結果が NOT_VERIFIED になることを PT9 に加え、再実行して検出した。
- 回帰（§7）は、この追加の後の tree で行った。

## 7. 回帰（実装の commit と同じ tree、commit の前に実行）

環境: macOS（darwin）、Node v26.8.1、Kiro Sandbox、cwd は repository の root。log は `/tmp/wp63/post-*.log`（commit していない）。

| Command | 終了 | 結果 | 前回（`521587c`） |
| --- | --- | --- | --- |
| `npm run typecheck` | 0 | error なし | 0 |
| `npm test` | 0 | 1038 / 371 / 55 pass、fail 0 | 1020 / 371 / 55 |
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95; product=NOT_RUN; IDE=NOT_RUN` | 95 |
| `node --test tools/prep/check.test.mjs` | 0 | 136 pass | 136 |
| `node --test tools/b2-entry/test/` | 0 | 155 pass | 155 |
| `npm run test:b1` | 0 | 107 pass、2 **skipped** | 107 pass、2 skipped |
| `git diff --check` | 0 | 問題なし | — |

- 増分の +18 は、phase-a の 9 件、precheck の 7 件、boundary の 2 件。
- b1 の 2 件の skip は、Kiro Sandbox が socket を listen できないため。pass として数えていない。

## 8. 監査

| 項目 | 結果 | 方法 |
| --- | --- | --- |
| Policy の SHA-256 | `24366323…701755`（不変） | `shasum -a 256 -c` |
| Pinned Test | `stage2b-entry-admission` `7183ddaf…a6a1c3`、`stage2b-refusal-boundary` `0bb18d1a…97a7a88`（不変、両方 pass） | 同上 |
| Production Flag | `*_ENABLED`、`*_AUTHORIZED`、`*_AVAILABLE`、`*_ACCEPTED`、`*_BOUND` の 11 個の export const は、HEAD と作業 tree で完全に一致 | 全 src の抽出と diff |
| 依存の循環 | HEAD と同じ 2 つだけ（`async-process-transport ↔ execution-gate ↔ lima-backend ↔ transport-authority-view`、`runtime-validation-acceptance ↔ runtime-validation-entry`）。新しい循環なし | Tarjan の SCC（HEAD と作業 tree） |
| package entry の到達性 | index の閉包は 45 module（不変）。readiness と precheck は index から到達しない | 静的な import graph |
| readiness の閉包 | 静的 47 → 33 module。`lima-backend`、`async-process-transport`、config writer、`vm-config-writer`、`execution-gate`、`controller-core` など 14 module が抜けた。実行時の graph（型だけの import を除く）には transport、backend、writer の module がない | `/tmp/wp63/closure*.txt`、boundary R-A2 |
| precheck の閉包 | 実行時の graph に readiness、registry、entry、lease、backend、transport、writer、testing がない | boundary R-P2 |
| Export | index の export は 224 → **233**（+9）。index の `export * from './lima-host-checks.ts'` を通して、新しい read-only な検査 9 個が加わった（F-63-3）。precheck、readiness、lease の名前は index にない | `Object.keys(import('src/index.ts'))` |
| Boundary | 37 件 pass（新しい 2 件を含む） | `boundary.test.ts` |
| B2 の拒否の条件 | `stage2b-refusal-boundary`（pin 済み）と `tools/b2-entry/test/`（155 件）が変更なしで pass。B2 の gate の定数は不変 | 回帰 |
| Phase A の GO に到達しないこと | PT12（実行）と §5.2 の条件（鍵、Agent、evidence writer、workload、pin、HDR-31） | test |

## 9. 未解決の指摘

| ID | 重さ | 内容 |
| --- | --- | --- |
| F-63-1（新規） | P1（実行の前） | readiness から外した backend の束縛のうち、「run の backend が、検査した limactl と Lima home を使うこと」は、今はどこでも強制されていない。`checkVmCreationBinding` は構成の digest、writer、transport だけを見る。WP6-4（Phase B）で、GO の前提として必ず加える必要がある。今は production の entry が拒否し、鍵がなく、GO にも到達しないので、実行の経路はない |
| F-63-2（新規） | P2 | `PREFLIGHT_ITEMS` の項目 7、8、10、11、13 の説明文が、WP6-3 の前の verifier を説明したまま残っている（HD-0005 で変更禁止）。変えるには別の決定が要る |
| F-63-3（新規） | P2 | package entry の export が +9 になった（lima-host-checks の `export *`）。どれも read-only か pure で、権限はない。`index.ts` は範囲外なので変更していない |
| F-63-4（新規） | 情報 | readiness の静的な graph は、型だけの import（authorization → run-registry）と registry の ownership journal を通して `process-transport` に届く。前からある経路で、実行時の graph には入らない |
| F-63-5（新規） | P2 | 承認済みの pin を使う readiness の項目 7、8 と precheck は、test では VERIFIED にならない。正常系は、pure な検査と core に合成の pin を与えて確かめただけ。所有者の規則と署名値の比較は静的な確認だけ |
| F-63-6（新規） | P2 | `precheckRuntimeValidationHostCore` はどんな環境も受ける。結果に SYNTHETIC と記し、権限もないが、Human が使う道具を作る時は承認済みの関数だけを呼ぶようにする |
| F-63-7（新規） | 情報 | precheck の lima_home は private root を受けないので、private root との重なりは検べない。readiness の項目 10 は `checkPrivateRuntimeRoot` で検べる |
| HDR-07 | 未決 | Lima 2.2.1 の binary の pin。Human が与えるまで、lima_binary も PRECHECK_PASSED も到達しない。実環境の Lima binary の検証が成功したとは主張しない |
| 既存 | — | N-P1-12（HDR-33。production の権限の出所は証明していない）、N-P1-13 / HDR-35、HDR-21、HDR-31 P0、N-P2-4、N-P2-5、N-P1-14B。WP6-2 追補の残存リスク（未完了の permit が close を止めること、S7 の未完了中の S10） |

## 10. 実行していない、または静的な確認だけの項目

- NOT_RUN: Lima、VM、guest、network、実際の Lima home、limactl、image、Node archive、private root に対する precheck と readiness（Kiro はこれらを参照していない）。
- 静的な確認だけ: limactl の所有者の規則、guest_image の署名値の比較、`checkVmCreationBinding` の production の分岐（APPROVED writer、REAL_GATED）、precheck が発行者の名前を持たないこと。
- 元の WP6-2 の LM / FM の mutation は再実行していない（NOT_RUN）。lease と entry は変更していない。

## 11. 推奨

| 対象 | 推奨 |
| --- | --- |
| WP6-3（Phase A readiness と非認可の precheck、非実行） | 独立レビューの後に **GO**（F-63-1 を WP6-4 の前提として開いたままにする） |
| WP6-4 以降、production の lease、Lima の pin の設定、実行 | **NO-GO**（未承認。F-63-1、HDR-07、HDR-31 ほか） |
