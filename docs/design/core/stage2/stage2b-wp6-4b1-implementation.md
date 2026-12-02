# Stage 2B WP6-4B1 実装報告（HD-0009、TEST-only、B1〜B6）

- 状態: 実装済み・検証済み。独立レビュー待ち。
- 実行: NO-GO のまま。Lima・VM・guest・network・実 OS process は NOT_RUN。
- 行っていないこと: production の authority の発行、trust key の登録、real OS adapter の登録、real transport・OS primitive への接続、production private root への access、Policy・pin 済みの test・`index.ts`・production flag の変更、WP6-4B2 以降、push・merge・PR。
- 改訂: `a959567` の後に、N-B8・N-B9 の記載（§8）、mutation の記録の訂正と詳細（§5）、監査情報の補足（§11）を追記した。Source・Test・Policy は変更していない。
- 設計の基準: `decisions/HD-0008.md`（設計の確定と追加の安全条件）、`decisions/HD-0009.md`（実装の承認）。
- 結果の区分: 本文書の「synthetic」は注入した in-memory の fake と一時 directory での実行、「static」は source の文字列・import graph の検査、「NOT_RUN」は実行していないもの。synthetic の結果を実測の Evidence として扱わない。

## 1. Commit

| 区分 | Commit |
| --- | --- |
| Baseline | `71f8a2efbd4451876450f7f1ce8b1c8d47f8ea0b`（HD-0008） |
| Human Decision | `3d5e258`（HD-0009 の単独 commit。記録の SHA-256 `fc095ad6…de22bf` が file と一致し、HEAD に含まれることを確かめてから実装を始めた） |
| Implementation | `f92798c`（Source 7 + Test 7 の 14 file だけ。名前を指定して stage した） |
| Evidence / Report | 本文書の commit |

## 2. 変更した file（HD-0008 で確定した Source 7・Test 7 だけ）

| 区分 | File | 項目 |
| --- | --- | --- |
| Source | `src/runtime-validation-lease.ts`（`config_verify`、`LeaseCreation`、effect-bound の完了の規則） | B1、B3、B4 |
| Source | `src/runtime-validation-config-writer.ts`（S6 の公開の記録、S7 の verify-only、`bindCreatePermit`、`publishedConfigOf`、`publishedConfigOfLease`） | B1 |
| Source | `src/runtime-validation-rv-transport.ts`（観測の記録、`GATES` の brand、公開済みの path だけの create、`isRvLimaTransport`、`rvTransportLeaseIs`、`rvTransportObservations`） | B1、B3、B5 |
| Source | `src/runtime-validation-entry.ts`（S7 の公開済み構成の照合を `checkPhaseBHostBinding` に追加） | B1、B2 |
| Source | `src/lima-backend.ts`（`limaBackendTransportIs` の 1 関数、+6 行 / -0 行） | B6 |
| Source | `src/runtime-validation-phase-b-driver.ts`（新規） | B2、B3、B4 |
| Source | `src/testing/rv-transport-for-tests.ts`（新規、`registerRvGateForTests`） | B5 |
| Test | `test/stage2b-phase-b-driver.test.ts`（新規、22 件） | B2〜B6 |
| Test | `test/stage2b-config-publication.test.ts`（新規、6 件） | B1 |
| Test | `test/stage2b-effect-completion.test.ts`（新規、5 件） | B3、B4 |
| Test | `test/stage2b-lease-effects.test.ts`（LE1 の計画、LE2 の `config_verify`、LE4/5・LE7/8/10 を `step()` 経由に） | B1、B3 |
| Test | `test/stage2b-rv-transport.test.ts`（`writerStep`、create は `config_path_not_published`、TG3） | B1 |
| Test | `test/stage2b-config-writer-lease.test.ts`（CW4 の後半が `effects_incomplete`） | B3 |
| Test | `test/boundary.test.ts`（WRITING_TESTS、factory・lease の importer、R-B1/R-B2、RV gate の importer、新しい R-D1〜R-D7） | 全体 |

- `git diff --name-only 71f8a2e` と追跡外の file で確かめた。この 14 file と `decisions/HD-0009.md` 以外に変更はない。既存の追跡外の file（`apps/studio/review-screenshots/`、`candy-bundle/`、`docs/evidence/b1/b1-isolation-summary.{json,md}`）は変更も add もしていない。
- `src/index.ts` は `3d5e258` と同一。B2 の module（lima-backend の上記 1 関数以外、async-process-transport、process-transport、vm-config-writer、ledger、lima-command、controller-core ほか）は `71f8a2e` と同一。

## 3. 実装の要点

### B1: S6 で一度だけ公開、S7 は検証だけ（案 C）

- lease に束縛された writer は、S6 の permit の `config_publish` slot で一度だけ書く。書いた後、writer 自身の identity と内容の照合（inner writer の `publishedDigest`）で読み戻し、path・VM 名・digest を記録する（`PublishedConfig`、frozen）。
- 公開の後の `write()` は書かない。S7 の permit（`bindCreatePermit` で渡す）の `config_verify` slot を消費し、同じ path、bound な rendering の text、記録した digest の読み戻しを確かめるだけ。permit は一度で消える。
- S7 の計画は `['list', 'config_verify', 'create']`。gate の create は、この lease が公開した path だけを受ける（`config_path_not_published`）。
- 差し替え（同じ内容で別の inode）、内容の変更、削除は、verify の FAILED と S7 の `published_config_changed` になる。削除した file を writer が書き直すことはない。再公開（`bindPublishPermit` の 2 回目）は `writer_publish_already_used`。
- B2 の `createTrialVm` は変更していない。backend は今までどおり write → readBack → create の順に呼び、その write が verify になる（`stage2b-identity-binding.test.ts` の静的な順序の検査も PASS）。

### B2: S7 の必須の gate（順番に、どれも fail closed）

driver の `createVmPhaseBForTests` は、作成の前に次を順に通す。どれかが拒否すれば `createTrialVm` を呼ばずに返る。

1. `checkPhaseBHostBinding(lease, backend, 'S7', writer)`（公開済みの構成の照合を含む）
2. `checkVmCreationBinding(admission, backend, writer)`（本体は変更なし）
3. 公開済みの構成: この run の VM 名、admission の digest、writer での読み戻し
4. lease・S7 permit・この lease の gate・backend の transport の identity（C-BK）・writer と lease の束縛

- driver は src の中で `requestLeaseStep` / `completeLeaseStep` を呼ぶ唯一の module（R-D 系の boundary で固定）。lease ごとに一度に 1 step（`driver_busy`）。
- S8 / S9 は扱わない（WP6-4B1 の範囲外）。

### B3: 別々の状態

- effect slot（lease）、command の観測（gate の `EXITED_0` / `EXITED_NONZERO` / `UNCONFIRMED`）、backend の結果、synthetic ledger（test の store）、receipt（lease）を別々に持つ。
- effect を一つでも消費した lease では、SUCCEEDED にその step の計画の slot が全部要る。足りなければ `effects_incomplete`。S10・S11 では RECOVERY_REQUIRED、他の step では CLEANUP_ONLY に縮む。
- slot の消費だけでは成功にならない。driver は、slot・観測・backend の結果・ledger が揃ったときだけ SUCCEEDED を申告する。
- driver の結果はすべて `origin: 'TEST'` で、`acceptRuntimeValidation` は受理しない（EV-1）。production の entry は REFUSED のまま。

### B4: S7 の ISSUED_UNKNOWN と S10

- lease の creation の区分: NONE / NOT_ISSUED / ISSUED_SUCCEEDED / ISSUED_FAILED / ISSUED_UNKNOWN。create の slot と申告された結果から決まる。拒否された SUCCEEDED は、create の slot を使っていれば ISSUED_UNKNOWN、使っていなければ NOT_ISSUED。
- S10 の slot: 全部（list, delete, list）。listing だけで閉じてよいのは NOT_ISSUED か ISSUED_FAILED のときだけ。
- driver の S10 の SUCCEEDED は、HD-0008 §2 の 4 条件をすべて要る: (1) 作成の終了（create が発行されていない、または観測が確定した終了）、(2) 削除の観測（delete の exit 0 と後の listing）または不在の観測、backend の DELETED、(3) この lease に UNCONFIRMED の観測が残っていない、(4) lease が slot を受け入れ、synthetic ledger が DELETE_VERIFIED を記録する。どれかが欠ければ RECOVERY_REQUIRED。
- **WP6-4B1 では、ISSUED_UNKNOWN の後の S10 は一度も SUCCEEDED にならない。** 条件 (1) の「作成の process の終了の独立した確認」を与える手段がこの範囲にないため。後から VM ができる場合（UL1）も、listing に VM がない場合（UL2）も、fake が throw する場合（UL3）も、RECOVERY_REQUIRED のまま。scripted fake の観測は実 OS process の終了の証明ではない。
- N-B7: backend の未回収 process の検査は `AsyncRealLimaTransport` 以外の transport の後ろでは見えない。そのため gate が観測を記録し、driver はそれで判定する。

### B5: TEST_DOUBLE の登録

- `registerRvGateForTests` は `src/testing/` だけにある。`isRvLimaTransport`（module 内の WeakSet の brand）が真の gate だけを、一度だけ登録する。copy、Proxy、`Object.create`、手作りの object、production の transport は拒否する。
- gate は TEST_DOUBLE の inner だけを受ける（REAL_GATED、REAL_WITH_TEST_ADAPTER は拒否）。REAL_GATED への昇格の経路はない。

### B6: C-BK

- `limaBackendTransportIs(backend, transport)`: backend の構築時の transport と同じ object かを比べるだけ。transport の参照は返さず、何も保存しない。constructor・lifecycle・B2 の実行経路は変更なし。
- package entry の export は 235 → 236（`index.ts` は変更なし、lima-backend の re-export による）。

### entry の設計の調整（レビューで確認を依頼）

- 公開済みの構成の照合は `checkPhaseBHostBinding` の S7 に加えた。`checkVmCreationBinding` の本体と、pin 済みの `admitRuntimeValidation` の slice は変更なし（`slice.mjs` で確認）。
- 照合は、writer がこの lease に束縛されているときだけ評価する。別の writer は既に `config_writer_not_for_lease` で拒否される。範囲外の `stage2b-host-binding.test.ts`（positive の S7 は `['config_writer_not_for_lease']` を期待）を変えないための調整で、fail closed の性質は変わらない（F-64B-1）。

## 4. Test の結果（すべて PASS、synthetic）

| File | 件数 | 結果 |
| --- | --- | --- |
| `stage2b-phase-b-driver.test.ts` | 22 | PASS |
| `stage2b-config-publication.test.ts` | 6 | PASS |
| `stage2b-effect-completion.test.ts` | 5 | PASS |
| `stage2b-lease-effects.test.ts` | 10 | PASS |
| `stage2b-rv-transport.test.ts` | 9 | PASS |
| `stage2b-config-writer-lease.test.ts` | 6 | PASS |
| `boundary.test.ts` | 40 | PASS |
| `stage2b-*.test.ts` + `boundary.test.ts` の全体 | 282 | PASS（exit 0） |

項目と test の対応:

| 項目 | Test | 区分 |
| --- | --- | --- |
| S6 の一度の公開、identity と digest の記録、S7 で書かない | CP1、driver の CP2、positive | synthetic |
| 公開なしの S7 の拒否 | CP2（publication） | synthetic |
| 差し替え・変更・削除・再公開の拒否 | CP3、CP4、MG1、MG1b | synthetic |
| 別の path・VM 名、slot を消費しない拒否 | CP5 | synthetic |
| 束縛されていない writer は WP2 のまま | CP6、CW5 | synthetic |
| gate の順序と、各拒否が `createTrialVm` の前に返ること | MG2 / MG3、R-D2 | **static のみ** |
| gate 1・3・4 の拒否 | MG1、MG1b、MG4、MG5 | synthetic |
| 一度に 1 step | MG6 / RC1 | synthetic |
| SUCCEEDED に slot・観測・backend・ledger が要る | S7-1、EC1、EC4、CW4 | synthetic |
| FAILED / UNKNOWN はいつでも申告できる、WP6-2 の完了の互換 | EC2、EC5 | synthetic |
| creation の区分ごとの S10 | EC3 / S10-4 / S10-5 / S10-6、S7-2 / S10-2、S10-3、S7-4 / S10-1 | synthetic |
| ISSUED_UNKNOWN の後の遅延作成 | S7-3 / UL1、UL2 / S10-9、UL3 | synthetic |
| 削除中・前の step の UNCONFIRMED | S10-7、S10-10 | synthetic |
| delete exit 0 でも VM が残る | S10-11 | synthetic |
| ledger が DELETE_VERIFIED を拒否 | S10-8 | synthetic |
| TEST の結果は Evidence にならない | EV-1 / PX2 | synthetic |
| 登録は brand 済みの gate だけ、一度だけ | RG-1〜RG-6 | synthetic |
| C-BK の identity、export 236 | BK-1〜BK-4 | synthetic + static |
| import の境界（driver だけが lease の step を呼ぶ、RV gate の importer、src/testing の分離） | R-D1〜R-D7、R-L2、R-L7、R-B1、R-B2、R-B9 | static |

- mutation の生き残りを調べる途中で、次の test を追加・強化した: S10-10、S10-11、UL3、CP5 の slot の確認、MG5 の `rvTransportLeaseIs`、S7-4 の rule の完全一致。

## 5. Mutation の結果

手順: `/tmp/wp64/run-mut.sh` が mutation ごとに 1 箇所を変え、`stage2b-*.test.ts` と `boundary.test.ts` を実行し、file を戻して SHA-256 の一致を確かめる。最終の実行では全件 `restored`。

### 新しい mutation（49 件: test が検出 43 件、等価 6 件。M-BK-3 は 49 件の外で、監査で検出）

検出した test の欄の読み方（訂正を含む）:

- `run-mut.sh` は、失敗した test の名前の **接頭辞** だけを記録する（`sed` で ID の部分を切り出し、重複を除く）。そのため 1 つの記録が複数の test を指すことがある。下の表の「記録」は `/tmp/wp64/b-mut.txt` の値をそのまま写した。
- `a959567` の版の表では、接頭辞から 1 つの test を推定して書いた箇所があった（例: M-EC3 → S10-8、M-S7-2 → S7-1）。推定は記録ではないので、この版では記録の値に直し、推定は「候補」とした。M-PX1 は boundary の静的な test でも検出されていたので加えた。

| 記録の接頭辞 | 指す test（候補） | File | 区分 |
| --- | --- | --- | --- |
| `S7` | S7-1、S7-2 / S10-2、S7-3 / UL1、S7-4 / S10-1 のいずれか | phase-b-driver | synthetic |
| `S10` | S10-3、S10-7、S10-8、S10-10、S10-11 のいずれか | phase-b-driver | synthetic |
| `UL2 / S10` | UL2 / S10-9 | phase-b-driver | synthetic |
| `EC3 / S10` | EC3 / S10-4 / S10-5 / S10-6 | effect-completion | synthetic |
| `CP2` | CP2（config-publication）または CP2（phase-b-driver） | 2 file | synthetic |
| `MG2 / MG3` | MG2 / MG3 (static) | phase-b-driver | **static** |
| `positive(driver)` | positive: S3-S11 through the mandatory gates … | phase-b-driver | synthetic |
| `TG` | TG positive | rv-transport | synthetic |
| `Stage 2B WP6-4B1` | boundary の `Stage 2B WP6-4B1: R-D1-R-D7 …` | boundary | **static** |
| `Stage 2B WP6-4A` | boundary の `Stage 2B WP6-4A: R-B1-R-B4, R-B6, R-B8-R-B10 …`（M-PX1 が消す文字列 `transportAuthorityOf(inner) !== 'TEST_DOUBLE' \|\|` を 1084 行で検査する test） | boundary | **static** |
| その他（CP1、CP3〜CP5、MG1、MG1b、MG4〜MG6 / RC1、EC1、EC4、CW4、TG2、TG3、UL3、RG-1、BK-1、EV-1 / PX2） | 名前のとおり 1 件 | 各 file | synthetic |

#### 検出した 43 件

「動的」は synthetic な test の失敗で検出したもの、「静的のみ」は source の文字列の検査だけで検出したもの。

| ID | 変異 | 記録（失敗数・接頭辞） | 検出の区分 |
| --- | --- | --- | --- |
| M-CP1 | S7 で verify せず書き直しの経路へ | 12: CP1、CP2、CP5、MG6 / RC1、S10、S7、UL2 / S10、UL3、positive(driver) | 動的 |
| M-CP2 | verify の identity / digest の照合をやめる | 2: CP3、CP4 | 動的 |
| M-CP3 | verify の path の照合をやめる | 1: CP5 | 動的 |
| M-CP4 | `config_verify` の slot を消費しない | 10: CP2、MG6 / RC1、S10、S7、UL2 / S10、UL3、positive(driver) | 動的 |
| M-CP5 | entry の `config_not_published` をやめる | 1: CP2 | 動的 |
| M-CP6 | entry の `published_config_changed` をやめる | 3: CP3、CP4、MG1b | 動的 |
| M-CP8 | gate の公開済み path の照合をやめる | 2: TG、TG3 | 動的 |
| M-MG1 | gate 1 の呼び出しを消す | 4: MG1、MG1b、MG2 / MG3、Stage 2B WP6-4B1 | 動的 + 静的 |
| M-MG1r | gate 1 の結果を捨てる | 3: MG1、MG1b、Stage 2B WP6-4B1 | 動的 + 静的 |
| M-MG2 | gate 2 の呼び出しを消す | 2: MG2 / MG3、Stage 2B WP6-4B1 | **静的のみ** |
| M-MG2r | gate 2 の結果を捨てる | 1: Stage 2B WP6-4B1 | **静的のみ** |
| M-MG3 | gate 3 を消す | 1: Stage 2B WP6-4B1 | **静的のみ** |
| M-MG4a | S4 の transport の identity の照合をやめる | 1: MG4 | 動的 |
| M-MG4c | S4 と S7 の両方でやめる | 1: MG4 | 動的 |
| M-MG5 | 一度に 1 step（`driver_busy`）をやめる | 1: MG6 / RC1 | 動的 |
| M-MG6 | lease の host binding の nonce・runId の照合をやめる | 1: MG5 | 動的 |
| M-EC1 | effect-bound の完了の検査をやめる | 4: CW4、EC1、EC3 / S10、EC4 | 動的 |
| M-EC2 | S10 の listing だけを常に許す | 1: EC3 / S10 | 動的 |
| M-EC3 | S10 の DELETE_VERIFIED の ledger の検査をやめる | 1: S10 | 動的 |
| M-EC4 | effect-bound の印を付けない | 4: CW4、EC1、EC3 / S10、EC4 | 動的 |
| M-EC5 | `effects_incomplete` の後に lease を縮めない | 3: EC1、EC3 / S10、EC4 | 動的 |
| M-S7-2 | S7 の RESOURCE_CREATED の照合をやめる | 1: S7 | 動的 |
| M-S7-3 | 不明な create を FAILED と扱う | 1: S7 | 動的 |
| M-S7-4 | creation の区分を記録しない | 3: EC3 / S10、S7 | 動的 |
| M-S7-5 | create の発行を記録しない | 1: EC3 / S10 | 動的 |
| M-S7-6 | create がないのに SUCCEEDED と申告 | 1: S7 | 動的 |
| M-S10-1 | ISSUED_SUCCEEDED の後に listing だけを許す | 1: EC3 / S10 | 動的 |
| M-S10-2 | ISSUED_UNKNOWN の後に listing だけを許す | 1: EC3 / S10 | 動的 |
| M-S10-2d | M-S10-2 + driver の作成の終了の判定を外す | 1: EC3 / S10 | 動的 |
| M-S10-4 | UNCONFIRMED の観測を無視する | 1: S10 | 動的 |
| M-S10-5 | backend の DELETED を要らなくする | 1: S10 | 動的 |
| M-UL2 | inner の throw のとき UNCONFIRMED を記録しない | 1: UL3 | 動的 |
| M-UL3 | 確定しない結果を EXITED_NONZERO と分類 | 3: S10、S7、UL2 / S10 | 動的 |
| M-ULc | M-UL + UNCONFIRMED の無視（M-S10-4） | 2: S10、S7 | 動的 |
| M-RG-1 | 登録の brand の検査を消す | 2: RG-1、Stage 2B WP6-4B1 | 動的 + 静的 |
| M-RG-2 | 登録の brand を `instanceof` にする | 2: RG-1、Stage 2B WP6-4B1 | 動的 + 静的 |
| M-RG-3 | 二重の登録を許す | 1: RG-1 | 動的 |
| M-RG-4 | gate の brand を `instanceof` にする | 1: RG-1 | 動的 |
| M-RG-5 | gate が別の lease も受ける | 1: MG5 | 動的 |
| M-PX1 | gate が REAL_WITH_TEST_ADAPTER を受ける | 2: Stage 2B WP6-4A、TG2 | 動的 + 静的 |
| M-BK-1 | identity でなく authority を比べる | 3: BK-1、MG4、Stage 2B WP6-4B1 | 動的 + 静的 |
| M-BK-2 | identity でなく constructor を比べる | 2: BK-1、Stage 2B WP6-4B1 | 動的 + 静的 |
| M-EV-1 | driver の origin を production にする | 4: EV-1 / PX2、S7、Stage 2B WP6-4B1、positive(driver) | 動的 + 静的 |

- 動的: 40 件（うち 8 件は静的な検査でも検出）。静的のみ: 3 件（M-MG2、M-MG2r、M-MG3。§11.5）。
- M-S10-3、M-S10-6、M-UL の生き残りを受けて追加・強化した test（S10-10、S10-11、UL3、CP5 の slot、MG5 の `rvTransportLeaseIs`、S7-4 の rule）は、上の最終の実行の前に入れた。

#### 等価な 6 件（すべての test が PASS したまま）

| ID | 変異 | 等価とした理由（他の規則） | 根拠の区分 |
| --- | --- | --- | --- |
| M-CP7 | entry の `published_config_digest_mismatch` と `published_config_not_in_bound_dir` を消す | `PublishedConfig` は束縛された writer の `write()` だけが作る。digest は writer の binding の digest（読み戻しが一致したときだけ記録）、path は `#nameOf` が通した binding の directory の下。binding と host binding の一致は S7 の他の規則（backend の configDir・binding と host binding の照合）が確かめる。この 2 規則だけが拒否する状態を、今の constructor では作れない | static（source の読み） |
| M-MG4b | S7 だけ transport の identity の照合を消す | driver の `d.backend` は S4 の照合（`limaBackendTransportIs`）を通った後にだけ記録され、backend の transport は構築後に変わらない。S4 の照合を消す M-MG4a・M-MG4c は MG4 で検出 | static + M-MG4a/c の結果 |
| M-S7-1 | S7 の create の exit 0 の観測の照合を消す | backend は create の exit 0 のときだけ CREATED を返す（`lima-backend.ts` の `create_exit_nonzero`）。結果と観測は同じ fake の結果から来る | static（B2 の source） |
| M-S10-3 | 削除の後の listing を driver が要らなくする | lease の `effectsComplete` が S10 の slot を 3 つ要る（ISSUED_SUCCEEDED / ISSUED_UNKNOWN の後）。backend は delete の exit 0 の後に必ず listing する | static + M-EC2 の結果 |
| M-S10-6 | 削除の観測の exit 0 の照合を消す | backend は delete の非 0（`delete_exit_nonzero`）と listing の失敗で DELETED を返さない。exit を報告しない結果は UNCONFIRMED になり、`unconfirmed(d)` で拒否される（M-S10-4 は S10-10 で検出） | static + M-S10-4 の結果 |
| M-UL | UNCONFIRMED の create を終了とみなす | UNCONFIRMED の観測は消えないので `!unconfirmed(d)` が拒否する。両方を外す M-ULc は 2 件の失敗で検出 | M-ULc の結果 |

- 6 件はどれも、別の規則（lease、backend、driver の別の条件）が同じ状態を拒否するための等価。どちらかの規則が変わると等価は成り立たない（F-64B-4）。

### 既存の mutation の再実行（全件検出）

| Group | 件数 | 結果 |
| --- | --- | --- |
| A1（M-LE1〜7、FM1〜FM8、作り直した LM1〜LM14） | 29 | 全件検出 |
| A2（M-HB1〜12） | 12 | 全件検出 |
| A3（M-TG1〜8。M-TG1 は観測の記録に合わせて pattern を更新） | 8 | 全件検出 |
| A4（M-CW1〜7） | 7 | 全件検出（M-CW2 も検出） |

- LM7・LM9 の pattern は lease の source に 2 回現れる（WP6-4A の時点から）。置換は最初の箇所（`requestLeaseStep`）に当たる。
- 手順の誤り（F-64B-2）: A2〜A4 の最初の実行で、復元の対象に `runtime-validation-host-binding.ts` と `runtime-validation-readiness.ts` を入れ忘れ、M-HB の変更が残った。後続の結果の不自然な失敗で気づき、2 file を `git checkout` で HEAD に戻し、`71f8a2e` と同一であることを確かめてから、全 file を対象に A2〜A4 を再実行した。上の表は再実行の結果。実装の commit はこの復元の後に作り、2 file を含まない。

## 6. 回帰（`/tmp/wp64/regress.sh b1final`、実装の commit の直前）

| Command | 終了コード | 結果 |
| --- | --- | --- |
| `npm run typecheck` | 0 | OK |
| `npm test` | 0 | runner-controller 1113 件 fail 0、vitest 371 / 371、candidate-gate 55 |
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95; product=NOT_RUN; IDE=NOT_RUN` |
| `node --test tools/prep/check.test.mjs` | 0 | 136 pass |
| `node --test tools/b2-entry/test/` | 0 | 155 pass |
| `npm run test:b1` | 0 | 109 件（107 pass、2 skip: Kiro の Sandbox が socket の待ち受けを拒否するため。NOT_RUN） |
| `git diff --check` | 0 | 問題なし（追跡外の新しい 5 file も `git diff --no-index --check` で問題なし） |

- 環境: macOS（darwin）、zsh、Node.js v26.8.1、Kiro の Sandbox の中。対象: repository 全体の上記 command。
- npm test は WP6-4A の 1079 件から 34 件増えた（driver 22、publication 6、effect-completion 5、boundary 1）。
- vitest の既知の flaky（`target.test.tsx`）は今回は起きなかった。

## 7. 監査

| 項目 | 結果 |
| --- | --- |
| Policy（`prep-policy.json`） | SHA-256 `24366323…701755`、HD-0009 と一致、変更なし |
| pin 済みの test | `stage2b-entry-admission.test.ts`、`stage2b-refusal-boundary.test.ts` の SHA-256 が保存値と一致。LT4 の文字列、`stage2b-identity-binding.test.ts` の静的な順序も PASS |
| production flag | `graph.mjs` の HEAD と作業木の flag の一覧が同一（11 件、`REAL_EXECUTION_ENABLED = false` ほか） |
| `index.ts` | `3d5e258` と同一。export 236（235 + `limaBackendTransportIs`） |
| lima-backend | `71f8a2e` との差は `limaBackendTransportIs` の追加だけ（+6 / -0） |
| 循環 | 既存の 2 つだけ（async-process-transport ↔ execution-gate ↔ lima-backend ↔ transport-authority-view、runtime-validation-acceptance ↔ runtime-validation-entry） |
| index の closure | 45 file（変化なし）。readiness・precheck・driver は含まない |
| lease の importer（src） | 4（config-writer、entry、driver、rv-transport） |
| `requestLeaseStep` / `completeLeaseStep` の呼び出し（src） | driver だけ（lease 自身を除く） |
| readiness の closure | lima-backend、host-binding、driver、rv-transport を含まない |
| `checkVmCreationBinding`、`admitRuntimeValidation` の slice | 変更なし（`slice.mjs`、基準 `f715a8e`） |
| TEST / production の分離 | driver は production の admission と TEST でない lease を拒否し、結果は `origin: 'TEST'`。acceptance・evidence writer・measured path を名指さない（R-D 系） |

## 8. 未解決の指摘

| ID | 重さ | 内容 |
| --- | --- | --- |
| F-64B-1（新規） | P2 | entry の S7 の公開済み構成の照合は、writer がこの lease に束縛されているときだけ評価する（§3 の調整）。範囲外の test の期待を保つための形で、拒否の結果は変わらない（根拠と限界は §11.3）。レビューでの確認を依頼する |
| F-64B-2（新規） | 手順 | mutation の復元の対象の入れ忘れ（§5）。検出して戻し、再実行した。commit には影響していない（SHA-256 の検査は §11.4。復元の前の SHA-256 は記録していない） |
| F-64B-3（新規） | P2 | gate 2（`checkVmCreationBinding`）と gate 3 の省略は、boundary の静的な検査（R-D2）だけが検出する。gate 3 は gate 1 の公開済み構成の照合と重なるため、synthetic の test では区別できない（保証の範囲と限界は §11.5） |
| F-64B-4（新規） | 情報 | §5 の等価な生き残り 6 件は、backend・lease の別の規則による多重の防御。どちらか一方の規則が後で変わると、この等価は成り立たなくなる |
| F-64B-5（新規） | 情報 | `create.length === 0` を NOT_ISSUED と扱うのは、gate が slot を消費した command を必ず記録することに依る（UL3 と M-UL2 で固定） |
| N-B7 | P1（TEST では対処） | backend の未回収 process の検査は real の transport の後ろでしか見えない。WP6-4B1 は gate の観測で補う。production では HDR-03 の範囲で扱う |
| N-B8 | P2（未解決） | WP6-4B1 の FAILED と UNKNOWN の区別は、fake が返す合成の観測（gate の `EXITED_0` / `EXITED_NONZERO` / `UNCONFIRMED` の分類）に基づく。production の証拠にはならない。WP6-4B1 では未解決のまま維持する |
| N-B9 | P2（未解決） | 場合 A（VM の不在。S10 を listing だけで閉じる NOT_ISSUED / ISSUED_FAILED の経路、S10-1・S10-2）は、Lima の `list` の出力に依存する。WP6-4B1 ではその出力も fake が返す。WP6-4B1 では未解決のまま維持する |
| ISSUED_UNKNOWN | P1 | 作成の process の終了を確かめる手段が WP6-4B1 にないため、ISSUED_UNKNOWN の後は常に RECOVERY_REQUIRED（§3 B4）。production では real の process の監督が要る |
| O-1 | P1 | TOCTOU の窓（path での起動）。同じ user による差し替えは防げない |
| O-2 | P1 | wrapper（gate）での permit の検査は TEST の証明だけ。production の effect には、command を実際に発行する object の中での強制が要る（HDR-02 案 A、HDR-03、WP6-4B2） |
| O-9 | P2 | TEST_DOUBLE の印は登録だけで付く（前からある問題）。B5 は登録できる object を brand 済みの gate に限った |
| F-64-2 | P2 | `beginRuntimeValidationRun` の即時関数（LT4 の文字列の順序）。WP6-4A からの継続で、今回は変更していない |
| 既存 | — | HDR-07（Lima の pin）、HDR-31 P0、HDR-35 |

## 9. NOT_RUN

- Lima、VM、guest、network、実 OS process、production の authority、production private root。
- 作成の process の終了の独立した確認（B4 の条件 1）: 手段がないため実施していない。
- `npm run test:b1` の 2 件（socket の待ち受け）。

## 10. 推奨

| 対象 | 推奨 |
| --- | --- |
| WP6-4B1（TEST-only、B1〜B6） | 独立レビューの後に **GO**（F-64B-1 の確認、§8 の指摘を開いたまま） |
| production の authority、WP6-4B2、production の実行 | **NO-GO** |

## 11. 監査情報の補足（`a959567` の後の追記。Source・Test・Policy は変更なし）

この節を書くために mutation を再び実行してはいない。§11.2〜§11.5 の値は、既にある記録（`/tmp/wp64/` の結果）と、作業木・commit に対する読み取りだけの command から取った。

### 11.1 新しい mutation 49 件

§5 の「検出した 43 件」と「等価な 6 件」の表のとおり。

### 11.2 M-BK-3 の検出方法と、動的な test で検出できない理由

- 変異: `lima-backend.ts` の `viewOf` の先頭に `void 0;` を 1 行足す（C-BK の関数の外）。実装の commit の前に一時的に当て、元に戻して SHA-256 の一致を確かめた（`BK3_restored`）。
- 検出: `git diff --numstat 71f8a2e -- src/lima-backend.ts` が、期待の `6	0` でなく `7	0` になった。static な監査。
- 変異を当てている間に実行した test は `test/stage2b-phase-b-driver.test.ts` だけで、`fail 0`。`npm test` 全体は、この変異では実行していない（NOT_RUN）。
- 動的な test で検出できない理由: HD-0009 B6 の条件（constructor・lifecycle・B2 の実行経路を変えない）は、**差分の範囲** の条件で、振る舞いの条件ではない。`void 0;` は振る舞いを変えないので、どの test にも区別できない。振る舞いを変えない変更が B6 に反することは、差分を見る監査でしか分からない。boundary の R-D6 は `limaBackendTransportIs` の本文を完全一致で固定するが、lima-backend の他の部分は見ない。
- numstat の限界: 行の数しか見ない。追加 6 行のどれかを書き換えて行数を保つ変更は検出しない（その場合は R-D6 が検出する）。関数の外の 1 行を変え、同時に関数の中の 1 行を消すような変更も、numstat の数で区別する。より厳しい基準として、現在の差分を記録する。
  - hunk は 1 つ: `@@ -463,6 +463,12 @@`（`limaBackendUsesConfigWriter` の直後）。
  - 差分の +/- の行（`git diff 71f8a2e HEAD -- src/lima-backend.ts | grep '^[+-][^+-]'`）の SHA-256: `94a3d35f792fe8ca31d78c432568bf97ec2c5fe423f594f2920dfa6e6c07883d`。
  - 作業木と HEAD の `lima-backend.ts` の SHA-256: `5e71a140fceb36757c41d1a4a6bed4abdf7a1a15ad7cbc39b01e71cb147eb92c`。

### 11.3 F-64B-1: 公開済み構成の照合を省いても S7 に到達できない根拠

調整後の entry（`checkPhaseBHostBinding`）の該当部分:

```ts
const published = stage !== 'S7' || !configWriterLeaseIs(configWriter, l) ? [] : …;
const rules = [...phaseBHostBindingRules(…), ...(stage === 'S7' && !configWriterLeaseIs(configWriter, l) ? ['config_writer_not_for_lease'] : []), ...published];
if (rules.length > 0) return fail(rules);
```

1. 照合を省くのは S7 で `configWriterLeaseIs(configWriter, l)` が偽のときだけで、その条件はそのまま `config_writer_not_for_lease` を加える。省いたときは必ず rules が空でなく、`fail` が lease を CLEANUP_ONLY に縮めて返る。照合を省き、かつ S7 の検査が通る組み合わせはない。
   - 動的な根拠: `stage2b-host-binding.test.ts` の positive（束縛されていない writer の S7 が `['config_writer_not_for_lease']` だけ）。この規則を消す M-CW5 は 23 件の失敗で検出された（§5、A4 の再実行）。
2. driver の gate 1 は、空でない rules で `createTrialVm` の前に返る（M-MG1、M-MG1r の検出。R-D2 の順序）。
3. gate 1 の後にも、別の規則が同じ状態を拒否する（多重の防御。gate 1 を外した場合の根拠）:
   - CLEANUP_ONLY の lease は、S7 の permit を出さない（`lease_execution_revoked`。LM7 の検出。publication の CP3 の作成の途中でもこの拒否を観測した）。
   - driver の入口: lease に公開の記録がなければ `not_published`。gate 3: 公開済み構成の VM 名・digest・writer での読み戻し。gate 4: `configWriterLeaseIs(writer, d.lease)`（`lease_gate_mismatch`）。
   - lease の S7 の計画は `list → config_verify → create` の順で、順序の違反は `effect_out_of_order`（M-LE6 の検出）。src の中で `config_verify` を消費するのは `RuntimeValidationConfigWriter.write()` の verify の分岐だけ（`grep "'config_verify'" src/*.ts` で 1 箇所）。その分岐は writer が lease に束縛され（`WRITER_LEASES`）、`bindCreatePermit` を受けていることを要る。`bindCreatePermit` は束縛と公開の記録を要る（`writer_not_for_lease`、`config_not_published`。publication の CP2・CP6）。
   - gate の create は、この lease が公開した path だけを受ける（`config_path_not_published`。M-CP8 の検出）。
4. 限界:
   - 3 は src の経路についての static な読みで、gate 1 を外した状態の全経路を test で確かめてはいない。
   - `consumeLeaseEffect` は export されており、src での importer は config-writer、rv-transport、lease 自身（boundary R-L2 の範囲）。test のコードは直接呼べる（rv-transport の test がそうしている）。この根拠は src の経路についてのもので、test のコードが lease を直接操作する場合は含まない。
   - production の lease は存在しないので、production では何も示していない。

### 11.4 F-64B-2: 復元の前後の SHA-256 の検査

| 時点 | 対象 | 結果 |
| --- | --- | --- |
| A2〜A4 の最初の実行（復元の対象 7 file） | 7 file | mutation ごとに `shasum -a 256 -c` が `restored`。ただし対象外の `runtime-validation-host-binding.ts` と `runtime-validation-readiness.ts` は検査されず、M-HB の変更が残った |
| 復元の前 | 上の 2 file | **SHA-256 は記録していない**。記録したのは `git diff --stat` だけ（host-binding: 4 行削除、readiness: 2 行追加・2 行削除）と、差分の行の内容 |
| 復元 | 上の 2 file | `git checkout --` で HEAD に戻した後、`git diff --quiet HEAD` と `git diff --quiet 71f8a2e` がともに一致（`restored_to_HEAD`、`equal_to_71f8a2e`） |
| 現在（この追記の時点） | `runtime-validation-host-binding.ts` | 作業木・HEAD・`71f8a2e` のすべてが `701696c5f8ec69baa404db9526bcc75dc27f915f5659ceeb3918e0a8561eb27d` |
| 現在 | `runtime-validation-readiness.ts` | 作業木・HEAD・`71f8a2e` のすべてが `4df06ec8a745712dbe332e2932497f60e2851d7c31cd1e9014f4669722a821fe` |
| 再実行（復元の対象 9 file） | A2〜A4 の 27 件 | 27 / 27 が `restored` |
| 最終の新しい mutation（9 file） | 49 件 | 49 / 49 が `restored` |
| A1（7 file） | 29 件 | 29 / 29 が `restored`。A1 の定義が変える file は lease と entry だけで、どちらも対象に含まれていた |

- 定義（a1、a2、a3b、a4、b）が変える file の和集合は 9 file で、再実行と最終の実行はこの 9 file を対象にした。
- 最終の実行の開始時の基準（`/tmp/wp64/bak/before.sha`）は、9 file すべてが HEAD の blob と一致し、現在の作業木に対する `shasum -a 256 -c` も 9 件すべて OK:

| File | SHA-256 |
| --- | --- |
| `src/runtime-validation-lease.ts` | `6a2ea901293a858fe57bd1ceaf28fc362662f65d271fa789f4c098eee1874e3b` |
| `src/runtime-validation-entry.ts` | `2c87e4b1faee1091f141e2527835215d0334398055c7aaa45c34998372df64b2` |
| `src/runtime-validation-readiness.ts` | `4df06ec8a745712dbe332e2932497f60e2851d7c31cd1e9014f4669722a821fe` |
| `src/runtime-validation-host-binding.ts` | `701696c5f8ec69baa404db9526bcc75dc27f915f5659ceeb3918e0a8561eb27d` |
| `src/runtime-validation-rv-transport.ts` | `ecdfc2aeabc8e54ea0812b8065f4e27dd7f2a9fa468a0649df809054ecd26fbb` |
| `src/runtime-validation-config-writer.ts` | `8c99982d02e0c1c68955f9def471b560a3886b044c23ecb8048c9ebd97c10bb8` |
| `src/runtime-validation-phase-b-driver.ts` | `809bba8c78469ed6920e9cd338ebad0db0b0e73734132b7c888a13c34939e11d` |
| `src/testing/rv-transport-for-tests.ts` | `1e05a1d80bdacef73ac6cbfc68e9b81e9f89b3f5df63c9426cd5376bd5fd71b4` |
| `src/lima-backend.ts` | `5e71a140fceb36757c41d1a4a6bed4abdf7a1a15ad7cbc39b01e71cb147eb92c` |

- 汚れた状態での A2〜A4 の最初の結果は捨て、§5 には再実行の結果だけを載せた。

### 11.5 F-64B-3: 静的な検査が保証する範囲と限界

対象の検査: boundary の `Stage 2B WP6-4B1: R-D1-R-D7`（comment を除いた source に対する R-D1・R-D2）と、driver の test の `MG2 / MG3 (static)`。

保証する範囲:

- R-D1: RV の module の中で `createTrialVm` / `deleteTrialVm` を呼ぶのは driver だけで、それぞれ 1 回。
- R-D2: `createVmPhaseBForTests` の本文で、次の 4 つの目印がこの順に現れ、どれも `await backend.createTrialVm(` より前にある。
  1. `const hb = checkPhaseBHostBinding(d.lease, backend, 'S7', writer);`
  2. `const vc = checkVmCreationBinding(d.admission, backend, writer);`
  3. `return no('VM_CREATED', 'published_config_mismatch');`
  4. `return no('VM_CREATED', 'lease_gate_mismatch');`
- R-D2: `if (hb.length > 0) return no('VM_CREATED'` と `if (vc.length > 0) return no('VM_CREATED'` という文字列が本文にある。
- MG2 / MG3: `checkPhaseBHostBinding(` → `checkVmCreationBinding(` → `backend.createTrialVm(` の順。
- この範囲で、gate 2・3 の呼び出しや return を消す変異（M-MG2、M-MG2r、M-MG3）は検出された。

限界:

- 文字列の位置を見るだけで、制御の流れは見ない。到達しない分岐（例: `if (false)` の中）に置いた gate、`hb` / `vc` の再代入、return を別の分岐に移す変更、`createTrialVm` への別の経路は検出しない。
- gate 3 の条件（VM 名、digest、読み戻し）の中身は見ない。条件の一部を弱め、return の文字列を残す変異は、静的にも動的にも検出されない見込み（この変異は実行していない。NOT_RUN）。gate 3 は gate 1 の公開済み構成の照合と重なるので、synthetic な test では gate 3 だけの拒否を作れない。
- gate 2 の `checkVmCreationBinding` は、呼ばれることだけを見る。production の admission だけに効く規則（APPROVED の writer、REAL_GATED の transport）は、production の admission がこの範囲に存在しないため、拒否の経路を動的に通していない。TEST の admission での規則は gate 1 と重なる。
- gate 4 の中の各条件は R-D2 の対象外（M-MG4b は等価、§5）。
