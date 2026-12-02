# Stage 2B WP5 sanitized evidence（報告）

| 項目 | 値 |
|---|---|
| 基準の commit（WP7 review 済み） | `dcdc660851da22b5edb9ea1d68cd56976ff37318` |
| code の commit | `69e81f0a65173d4e8e58565efc4cea88a2ac1961` |
| Human Decision | HD-0001 |
| Policy の SHA-256 | `24366323ad6cbc0e47102ae1cd47e3c1dd281b47b93a8c4e433d5e3bff701755`（変更なし） |
| 実行 | なし。VM、Lima、network、guest、workload、Candidate、Reference はすべて NOT_RUN |

## 1. 実装の範囲

| file | 内容 |
|---|---|
| `packages/runner-controller/src/runtime-validation-evidence.ts`（新規） | 純粋な module。summary の組み立て、canonical な serialize、strict な読み取りと検証、record との照合、Markdown の表示。file I/O はない |
| `packages/runner-controller/src/testing/sanitized-evidence-for-tests.ts`（新規） | 試験専用。TEST の record から SYNTHETIC_TEST の summary を作る（`allowTest: true` は src/testing/ だけ） |
| `packages/runner-controller/test/stage2b-sanitized-evidence.test.ts`（新規） | 非実行の試験 11 件。test 専用の一時 file の扱いもここにある |
| `packages/runner-controller/test/support/stage2b-record-fixtures.ts`（新規） | WP7 の試験と同じ作り方の、合成の TEST record |
| `packages/runner-controller/test/boundary.test.ts`（変更、規則の変更として報告） | `WRITING_TESTS` に新しい試験 file を 1 行追加。その試験は新しい OS の一時 directory にだけ書く |

変えていないもの: Policy、pin した試験（`7183ddaf…` stage2b-entry-admission、`0bb18d1a…` stage2b-refusal-boundary）、B2 の共有 gate、
`AGENT_EXECUTION_ENABLED`（false）、鍵、`EVIDENCE_WRITER_AVAILABLE`（false）、`executeRuntimeValidation`（常に REFUSED）、WP7 の module、
package.json と lockfile、Studio。

### Policy との関係（durable な書き込みを作らなかった理由）

- `sanitized_runtime_validation_evidence` は Allowed。一方で `sharing`、`public_verification_summary_generation`、
  `raw_private_output_in_repository`、`measured_evidence_*`、`synthetic_evidence_promotion_to_measured` は例外なしの Denied。
- 置き場所（roadmap の案は repository 内の evidence directory）は Human が決める項目で、まだ決まっていない。repository に入れる前に
  Human が中身を確認する手順も決まっていない。
- 本番の execution record は作れない（WP6 の範囲）ので、本番の summary を書く場面がない。
- 以上から、純粋な serialize と検証の契約と、試験専用の一時 file の扱いだけを作った。durable な writer は HG-WP5-1 とする。
  `EVIDENCE_WRITER_AVAILABLE` は false のままで、readiness の `evidence_collection_ready` は NOT_VERIFIED のまま。

## 2. 4 つの層の分離

| 層 | 実体 | summary との関係 |
|---|---|---|
| private な生の実行 evidence | 発行済みの execution record（生の Agent 応答、VM の名前、観測した構成、private path） | 中身は写さない。digest（`privateEvidenceRefs`）だけを持つ |
| 独立に検証した事実 | WP7 の acceptance を builder の中で再計算し、Agent 応答を再 parse した結果 | 呼び出し側が渡した acceptance は使わない |
| sanitized summary | closed で version 付きの canonical な文書 | allowlist の field だけ |
| acceptance の判定 | summary の `acceptance` の中にデータとして記録 | 権限は与えない（`authority` は固定の NONE） |

## 3. evidence schema（v1）と redaction の方針

外側の封筒は `{ format, body, bodyDigest }` で、`format` は `phantom-repro/stage2b-runtime-validation-sanitized-summary/v1`、
`bodyDigest` は body の canonical JSON の SHA-256。

| body の field | 値として許すもの |
|---|---|
| `format`、`operation` | 固定値（`…-body/v1`、`RUNTIME_VALIDATION_1VM`） |
| `evidenceClass` | `SYNTHETIC_TEST` / `PRODUCTION_RUNTIME_VALIDATION`（record の発行元から決まる。呼び出し側は選べない） |
| `executionClaim` | class ごとに固定: `NO_REAL_EXECUTION_SYNTHETIC_RECORD` / `PRODUCTION_ENTRY_RECORD_NOT_INDEPENDENTLY_PROVEN`。実行を証明したとは書けない |
| `measuredVerificationEvidence` | 常に `false` |
| `authority` | 常に `{ executionAuthorization: NONE, approval: NONE, productionAcceptance: NONE, sharing: NOT_APPROVED }` |
| `runRef` | `sha256(canonical({domain, runId}))` の仮名。run ID そのものは入れない |
| `artifacts` | `{status: ABSENT}`、または束縛がすべて成り立ったときだけ: audited commit（40 hex）、eim-v2 の digest、guest Agent、workload、guest image、VM 設定、Agent request の digest、runtime identity（`STAGE_2B_RUNTIME_IDENTITY` と完全一致） |
| `facts` | `{status: ABSENT}`、または開始した trial を再 parse できたときだけ: workload の結果（Controller が再計算）、測定値 6 個（`MEASURED` + 値、または `NOT_MEASURED`）、設定した limit（`APPROVED_CONFIGURATION_NOT_MEASURED` と表示）、cleanup の数と真偽、出力の切り詰めと byte 数 |
| `acceptance` | verifier の経路（class ごとに固定）、`ACCEPTED` / `NOT_ACCEPTED`、`POST_EXECUTION_ITEMS` の順の 5 項目の status、rule code（閉じた語彙） |
| `privateEvidenceRefs` | 生の Agent 応答の SHA-256、record のデータ部の canonical SHA-256 |
| `limitations` | class ごとに決まった code の集合と完全一致 |

redaction は allowlist 方式。

- すべての object は key の集合が完全一致でなければならない。未知の field は拒否する。
- 文字列は enum、digest、閉じた語彙の rule code のどれか。自由な文字列の field はない。
- rule code は、WP7 の acceptance と WP4 / WP4-P1 の応答 parser が出しうる code の閉じた集合だけを許す。新しい rule が増えると builder は
  fail closed（`rule_code_not_allowlisted`）になる。
- 入れないもの: private path、user 名、host 名、VM 名、run ID と trial ID、nonce、署名、key ID、decision ID、private data root、
  生の stdout / stderr（byte 数だけ残す）、guest の status と rule、acceptance の `basis` の文、診断の文。
- 多層防御として、serialize した文字列に deny scan をかける。path の接頭辞、`@`、`.local` などの host 名の接尾辞、鍵や token の形、
  `signatureBase64` / `nonce` / `password` などの語、40 文字以上の hex でない base64 様の列が対象。builder はさらに、record から得た
  private な値（run ID、VM 名、private root、nonce、生の出力など）が含まれていないかを確かめる。deny scan は allowlist の代わりではない。

## 4. provenance と integrity のモデル

| section | provenance（固定値） | 意味 |
|---|---|---|
| artifacts | `SIGNED_AUTHORIZATION_AND_CONTROLLER_BINDING` | 署名された値で、WP7 の束縛検査を通ったもの |
| workload | `CONTROLLER_RECOMPUTED` | 生の出力から WP3 の契約で再計算 |
| resourceUsage | `GUEST_REPORTED_CONTROLLER_PARSED` | guest の報告。Controller が形と範囲を検査しただけで、独立の測定ではない（WP4-P2） |
| configuredLimits | `APPROVED_CONFIGURATION_NOT_MEASURED` | 設定値。測定値ではない |
| cleanup | `EXECUTION_RECORD_REPORTED` | record の値。独立性は WP6 の収集に依存する（HG-WP7-2） |
| evidence | `CONTROLLER_PARSED` | 再 parse した応答の切り詰めと byte 数 |
| acceptance | `CONTROLLER_RECOMPUTED` | WP7 の判定を builder の中で再計算 |

reader（`readSanitizedRuntimeValidationSummary`）は、次のどれかに当たると `{ ok: false, status: NOT_VERIFIED }` を返す。

- 文字列でない、16384 byte を超える、deny scan に当たる、JSON でない、canonical な形と byte 単位で一致しない（空白、key の順、
  末尾の改行の違い）。
- 封筒が違う、`bodyDigest` が一致しない、Human が記録した digest（`expectedDigest`）と一致しない。
- schema の違反、provenance の欠落や矛盾、class と claim と verifier の経路と limitation の不一致。
- status の矛盾:
  - ACCEPTED なのに VERIFIED でない項目か rule がある。
  - facts がないのに NOT_RUN でない項目がある。
  - facts があるのに NOT_RUN の項目がある。
  - 測定値がない、または limit を超えるのに resource の項目が VERIFIED。
  - egress が 0 でないのに network の項目が VERIFIED。
  - 残留物があるのに cleanup の項目が VERIFIED。
  - 出力が切り詰められているのに evidence の項目が VERIFIED。
  - workload が SUCCESS でないのに runtime_acceptance が VERIFIED。
  - PRODUCTION の class なのに `production_guest_authority_absent` がない。

原本への参照: `verifySanitizedSummaryAgainstRecord` は、発行済みの record を持つ者が summary を作り直し、byte 単位で比較する。書き換えて
digest を付け直した summary、class を付け替えた summary は、record と一致しない。

integrity の強さ: `bodyDigest` は偶発的な変化しか検出しない（鍵がないので誰でも付け直せる）。意図的な改ざんの検出には、Human が記録した
digest（`expectedDigest`）か、record との照合が必要。summary に署名はない（HG-WP5-3）。

## 5. 非実行の試験と結果

`test/stage2b-sanitized-evidence.test.ts` には次の 11 件がある。すべて合成の TEST record で、実行はない。

1. 完全な合成の record から、closed で canonical な SYNTHETIC_TEST の summary ができる。読み戻し、決定的な再生成、record との一致、
   Markdown の表示を確認する。
2. synthetic と production の分離。
   - production の builder と照合は TEST の record を拒否する（`execution_record_not_production`）。
   - 偽の record は `execution_record_absent` になる。
   - 付け替えは矛盾として拒否する。矛盾のない付け替えでも NOT_ACCEPTED にしかならず、pin した digest とも record とも一致しない。
3. 権限がない。summary、その body、読み取り結果を acceptance、`executeRuntimeValidation`（REFUSED）、admission の判定に渡しても通らない。
   `EVIDENCE_WRITER_AVAILABLE` は false。authority、sharing、measured、claim を書き換えると拒否する。
4. private path、host 名、VM 名、run ID が漏れない。stderr に host 名と path を入れた record から作っても、summary に出ない。
5. credential、署名、nonce、生の出力が漏れない。鍵の形を入れた stdout からも漏れない。署名の base64 は `summary_opaque_payload` として
   拒否する。private 値の scan も確認する。
6. 未知の field は、どの階層でも拒否する。
7. 大きすぎる、途中で切れた、canonical でない、文字列でない入力を拒否する。切り詰めた出力は NOT_VERIFIED のまま残る。
8. digest の不一致と、serialize した後の改ざんを検出する。付け直した digest は、pin と record との照合で検出する。
9. provenance の欠落や矛盾、status の矛盾は NOT_VERIFIED になる。
10. NOT_RUN と NOT_VERIFIED は残る。束縛の失敗、開始していない trial、測定値の欠落、許可されていない guest のどれでも、VERIFIED や
    ACCEPTED への書き換えは拒否する。
11. 試験専用の一時 file。
    - `O_CREAT|O_EXCL|O_NOFOLLOW` と mode 0600 で作り、上書きしない。
    - symlink が置かれた場所には書かない。symlink を辿って読まない（ELOOP）。symlink の directory を拒否する。
    - 名前は検査する。生の file は変わらず、削除もしない。
    - disk 上で書き換えた file は NOT_VERIFIED になる。

結果:

| command | 結果 |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test` | node:test 976 pass（新しい試験 11 件を含む）、Vitest 371 pass、generator 55 pass |
| `node tools/prep/check.mjs` | `PREP_STATIC_OK checks=95` |
| `node --test tools/prep/check.test.mjs` | 136 pass |
| `node tools/prep/ci.mjs` | 1 回目は `PREP_CI_FAILED`（`Promise resolution is still pending but the event loop has already resolved`）。2 回目と 3 回目は `PREP_CI_ENTRY_OK`。WP5 は ci.mjs の対象を変えていない。不安定さの原因は調べていない |
| `node --test tools/b2-entry/test/` | 155 pass |
| `npm run test:b1` | 107 pass、2 skipped |
| `git diff --check` | 問題なし |

mutation（src の検査を 1 つずつ外して、新しい試験を走らせた）: 16 件中 15 件を検出した。

- 検出した検査: 未知 field、authority、判定の一貫性、facts なしの status、resource の一貫性、deny scan、private 値の scan（試験を追加
  してから検出）、size、canonical、body digest、pin した digest、production の経路での `allowTest`、rule の語彙、cleanup の
  provenance、record との照合。
- cleanup の provenance は、一括の script では置換が正しく当たらなかったので、手で当て直して検出を確認した。
- 検出できなかったもの: 「record の発行元から class を決める」処理を、常に SYNTHETIC_TEST にする変異。本番の record を発行できない
  ため、この範囲では試験できない。本番の summary の経路も同じ理由で試験できない。

## 6. セキュリティ上の限界

- summary に署名はない。`bodyDigest` は誰でも付け直せる。意図的な改ざんは、Human が記録した digest か、record との照合でしか
  検出できない。
- `runRef` は鍵を使わない hash なので、run ID が推測できれば対応も推測できる（`RUN_REF_IS_GUESSABLE_PSEUDONYM`）。
- `privateEvidenceRefs` の digest は、元の値を完全に知っている者には照合できる。秘密の値の hash を公開することにはならないが、
  推測できる値の存在は確認できる。
- 測定値は guest の報告で、独立の測定ではない（WP4-P2）。cleanup の値は record の報告で、独立性は WP6 に依存する（HG-WP7-2）。
- 時間の新しさは確かめない。古い summary の replay は検出しない（HG-WP7-4）。
- 閉じた rule の語彙は、WP7 と WP4 の rule の文字列を写したもの。そちらに rule が増えると、builder は fail closed になる
  （安全側だが、更新は別の review が要る）。
- deny scan はパターンに基づく。主な防御は closed schema で、scan はその補助。
- 一時 file の扱いは試験の中だけにあり、src に writer はない。本番の書き込み（置き場所、権限、原子性、Human の確認）はまだ設計していない。
- 本番の record がないので、PRODUCTION の summary の経路は実データで一度も通っていない。

## 7. Human Gate の登録簿（更新）

新しい gate:

| ID | 内容 |
|---|---|
| HG-WP5-1 | durable な summary writer と置き場所。repository に入れる前に Human が中身を確認する手順、`EVIDENCE_WRITER_AVAILABLE` を true にする判断、private root の `raw/` との関係。今は src に writer がない |
| HG-WP5-2 | sharing と公開。`sharing` と `public_verification_summary_generation` は Denied。summary の `authority.sharing` は常に NOT_APPROVED。共有の承認は、生成と判定から分けた別の手順として Human が決める |
| HG-WP5-3 | summary の integrity の強さ。署名がないので、digest をどこに記録するか（review の記録、commit など）、鍵を使った仮名や署名を入れるかを Human が決める |
| HG-WP5-4 | schema v1 の field の集合、閉じた rule の語彙、16384 byte の上限、limitation の code の review。WP7 / WP4 の rule が変わったときに語彙を更新する手順 |
| HG-WP5-5 | `boundary.test.ts` の規則の変更（`WRITING_TESTS` に 1 行追加）の review |

引き継いだ未解決の gate（変更なし）:

- HG-WP0-1〜3。
- WP2: APPROVED authority、reconcile の安全性、TOCTOU。
- HG-WP3-1（pin した試験との衝突）、HG-WP3-2。
- HG-WP4-1（guest Agent の実行は無効のまま）、HG-WP4-2（本番の guest authority がない）、HG-WP4-3、HG-WP4-4。
- WP4-P2（guest の rule は独立した evidence ではない）。
- HG-WP7-1（本番の execution record の発行）、HG-WP7-2（evidence の provenance の独立性）、HG-WP7-3（受入基準の値）、
  HG-WP7-4（時間の新しさと replay の防止）。

## 8. Human Review の要約

- **review の対象:** commit `69e81f0`（src 2 file、試験 2 file、boundary.test の 1 行）と、この報告書。
- **確かめてほしい点:**
  - schema v1 の allowlist（3 節）。
  - 4 つの層の分離（2 節）。
  - 検証の規則（4 節）。
  - durable な writer を作らなかった判断（1 節）。
  - `boundary.test.ts` の変更。
- **決めてほしいこと:** HG-WP5-1〜5。
- **この WP で変わらないこと:**
  - 入口は REFUSED のまま。
  - `EVIDENCE_WRITER_AVAILABLE` は false のまま。
  - production の acceptance と production の summary は作れない。
  - 実行は一度もしていない。
