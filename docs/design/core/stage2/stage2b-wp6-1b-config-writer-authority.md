# Stage 2B WP6-1b config writer の authority の強化（報告。実行なし）

| 項目 | 値 |
|---|---|
| 基準の commit（review 済み） | `86d0c4c170a5a7b4ca4f420b766d393506129fbc` |
| 実装の commit | `c49253870adffcf73429323baed6d48745d69308` |
| branch | `feat/task-b-b2-entry-closure`（push、merge、PR なし） |
| Human Decision | HD-0001（`Execution-Authorized: NO`） |
| 承認された範囲 | WP6-1b の非実行の実装のみ。Architecture A、HDR-24 = W-B′、試験の置き換えは r4 §6.4 の 4 file、package の entry から届く範囲を広げない |
| Policy の SHA-256 | `24366323…bff701755`（前後で一致） |
| pin した試験 | `stage2b-entry-admission.test.ts` = `7183ddaf…a6a1c3`、`stage2b-refusal-boundary.test.ts` = `0bb18d1a…97a7a88`（前後で一致。変更なし） |

## 1. 変えた file

| file | 変更 |
|---|---|
| `src/config-writer-authority.ts` | `APPROVED_CONFIG_WRITERS` と `recordApprovedConfigWriter` を削除。`ConfigWriterAuthority = 'TEST_DOUBLE' \| 'FACTORY'`。`recordFactoryConfigWriter` は TEST に記録済みなら `config_writer_is_test_double`、`recordTestConfigWriter` は FACTORY に記録済みなら `config_writer_is_factory` を投げる |
| `src/runtime-validation-config-writer.ts` | module の中の `APPROVED_RUNTIME_VALIDATION_WRITERS`（WeakSet、export しない）。`openRuntimeValidationConfigWriter` は `const r = open(input, checkPrivateRuntimeRoot, undefined);` の後で、`r.ok` のときだけ FACTORY の label と APPROVED の記録を付ける。読み取りだけの `isApprovedRuntimeValidationConfigWriter` を export |
| `src/lima-backend.ts` | `LimaBackendLogic.usesConfigWriter` と、真偽だけを返す `limaBackendUsesConfigWriter(backend, writer)`。provenance は変えていない（writer の参照を出さない） |
| `src/runtime-validation-readiness.ts` | `PreflightContext.configWriter?`。`verifyNetworkIsolationConfig(backend, configWriter?)` の APPROVED の行を、factory の同一性の検査と backend の同一性の比較の両方に置き換えた。basis の文字列と順序（実 transport の検査の後）は同じ |
| `src/runtime-validation-entry.ts` | `checkVmCreationBinding(admission, backend, configWriter?)`。rule `config_writer_not_approved` の条件を同じ二つに置き換えた。`admitRuntimeValidation` の本文は変えていない |
| `test/stage2b-config-writer.test.ts` | r4 §6.4 の置き換え（§4） |
| `test/stage2b-identity-binding.test.ts` | 静的な規則の置き換えと、backend の同一性の比較の試験の追加（§4） |
| `test/stage2b-async-binding.test.ts` | 2 つの文字列の検査の置き換え（§4） |
| `test/boundary.test.ts` | WP2 の試験を W-B′ の契約に置き換え（§4） |

ほかの file は変えていない。B2 の定数、鍵、gate、`PrivateRunRegistry.open`、Policy、pin した試験、Studio、Candy、B1 の evidence は不変。差分の中に `_ENABLED`、`_AUTHORIZED`、`_AVAILABLE`、`TRUSTED_*_KEYS` の代入の行はない（`git diff 86d0c4c | grep` の結果は 0 行）。

## 2. authority の所有の前と後

| | 前（`86d0c4c`） | 後（`c492538`） |
|---|---|---|
| APPROVED の記録の持ち主 | `config-writer-authority.ts`（package の entry から `lima-backend.ts` 経由で届く） | `runtime-validation-config-writer.ts`（届かない factory）の module の中の WeakSet |
| APPROVED を付ける関数 | `recordApprovedConfigWriter`（export されていて、どの module からも任意の object に付けられた。試験が `{}` に付けていた） | なし。記録は factory の production の open の中の一か所だけ |
| backend が受け入れる label | `TEST_DOUBLE` / `APPROVED` | `TEST_DOUBLE` / `FACTORY`（受け入れだけで、承認ではない） |
| 本番の判断（readiness、entry） | `p.configWriterAuthority !== 'APPROVED'`（label を読む） | `isApprovedRuntimeValidationConfigWriter(w)`（factory の同一性）**かつ** `limaBackendUsesConfigWriter(backend, w)`（backend の同一性） |
| writer の参照の公開 | なし | なし（r3 の W-B と違い、provenance に writer を入れない） |

FACTORY の label を誰かが任意の object に付けても、APPROVED にはならない。factory で作った本物の writer に label を後から付けても、production の open を通っていなければ APPROVED にならない（試験で確認）。

## 3. 到達と import の循環

| 確かめたこと | 結果 |
|---|---|
| 循環（強連結成分） | 既存の `runtime-validation-entry ↔ runtime-validation-acceptance` だけ。新しい循環なし |
| package の entry から届く module | 45（WP6-1a の後と同じ。増えていない） |
| 届かないままの module | `os-process-binding`、`os-clock-timer`、`vm-config-writer`、`host-clock-source`、factory、RV の entry と readiness、`candidate-handoff`、`src/testing/` |
| factory の importer | `runtime-validation-readiness.ts`、`runtime-validation-entry.ts`（どちらも `[R]`、`isApprovedRuntimeValidationConfigWriter` だけ）、`src/testing/config-writer-for-tests.ts` |
| 公開 export | 1 つ増えた: `limaBackendUsesConfigWriter`（`index.ts` の `export * from './lima-backend.ts'` による）。真偽だけを返し、writer を渡さない。index の export の総数は 223 → 224。`isApprovedRuntimeValidationConfigWriter`、`recordFactoryConfigWriter`、`configWriterAuthorityOf` は公開されない |

計算は `node -e` で src の static import を読み、強連結成分と到達を求めた（file を書かない。終了 code 0）。

## 4. security の試験の置き換え

| file | 前の保証 | 後 | 強さ |
|---|---|---|---|
| `stage2b-config-writer.test.ts`（9、12、236〜243 行） | test の writer は APPROVED にできない。APPROVED にした `{}` は TEST にできない（任意の object を APPROVED にできることを試験自身が示していた） | test の writer は FACTORY にできない（`config_writer_is_test_double`）、APPROVED でない。plain object、test の writer の copy、Proxy、`Object.create(RuntimeValidationConfigWriter.prototype)`、`Object.create(writer)`、core の writer のどれも APPROVED でない。FACTORY の label を付けた `{}` も、FACTORY の label を後から付けた core の writer も APPROVED でない。FACTORY の object は TEST にできない（`config_writer_is_factory`）。primitive の値も APPROVED でない | より強い |
| `stage2b-identity-binding.test.ts`（18 行の import、285〜286 行、P1 の試験の末尾） | APPROVED の `.add(` と記録関数の file の位置 | APPROVED の `.add(` は factory だけ。`recordFactoryConfigWriter(` は authority の file と factory だけ。src のどこにも `recordApprovedConfigWriter`、`APPROVED_CONFIG_WRITERS` がない。追加: `limaBackendUsesConfigWriter` は backend 自身の writer にだけ true で、copy、Proxy、`Object.create`、別の writer、`undefined`、backend でない object には false。provenance に `configWriter` の key がなく、どの値も writer でない。backend 自身の writer（TEST_DOUBLE）を渡しても本番の evidence は NOT_VERIFIED | 同等以上 |
| `stage2b-async-binding.test.ts`（183、200 行） | entry と readiness の `'APPROVED'` の label の比較の文字列と順序 | 新しい二つの条件の文字列。readiness の順序（実 transport の検査の後）は同じ。entry と readiness に `'APPROVED'` の label の比較が残っていないこと。161、203 行は不変 | 同等 |
| `boundary.test.ts`（WP2 の試験） | 記録関数は factory だけ、`.add(` は authority の file だけ、src のどこも factory を import しない、factory は届かない | src のどこにも APPROVED の記録の旧名がない。`.add(` は factory に 1 つ、`recordFactoryConfigWriter(` も 1 つ、どちらも real root の検査の後。APPROVED の集合は export されない。factory の importer は readiness と entry だけで、import するのは identity の検査の関数だけ（`src/testing/` は helper 1 つだけ）。factory は package の entry の graph にない。index は検査、label、factory を出さない。`config-writer-authority.ts` に `'APPROVED'` がない。backend の比較は真偽だけで、provenance に writer がない。`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED = false` と、B2 の capability factory が writer を参照しない検査は保った | より強い（「どこも import しない」は importer の allowlist に変わったが、到達、発行の一か所、公開の検査が加わった） |

消した主張はない。旧名の関数と集合がなくなったことを、より広い否定の規則で確かめている。

## 5. 試験の結果

**環境:** macOS（darwin）、zsh、Node.js v26.8.1。`limactl` は PATH にない（`command -v limactl` の終了 code 1）。

| command | 基準（`86d0c4c`） | 後（`c492538`） |
|---|---|---|
| `npm run typecheck` | 0 | 0 |
| `npm test` | 0（node 984 / 984、Studio vitest 371 / 371、candidate-generator 55 / 55） | 0（同じ数。試験の関数は増やしていない。主張を増やした） |
| `node tools/prep/check.mjs` | 0（`PREP_STATIC_OK checks=95`） | 0（同じ） |
| `node --test tools/prep/check.test.mjs` | 0（136 / 136） | 0（136 / 136） |
| `node --test tools/b2-entry/test/` | 0（155 / 155） | 0（155 / 155） |
| `npm run test:b1` | 0（109、pass 107、skip 2） | 0（同じ） |
| `git diff --check` | — | 0 |

**skip の 2 件（B1、前と同じ）:** 「synthetic Unix socket」と「unix socket: a real Node listener」。理由は試験自身の表示で「socket listening is not permitted here (Kiro Sandbox); runs in CI」。

## 6. mutation の結果

対象の試験: `boundary`、`stage2b-config-writer`、`stage2b-identity-binding`、`stage2b-async-binding`、`stage2b-entry-admission`、`stage2b-refusal-boundary`、`stage2b-readiness`、`public-api-closure`。mutation は一つずつ入れ、試験の後に `/tmp` の src の控えから戻した。戻した後の `src/*.ts` と `src/testing/*.ts` の SHA-256 は、mutation の前とすべて一致した。

| ID | 種類 | mutation | 結果 |
|---|---|---|---|
| W1 | FACTORY から APPROVED への昇格 | `isApprovedRuntimeValidationConfigWriter` が FACTORY の label も認める | 検出 |
| W2 | authority の偽造 | 任意の object を APPROVED とみなす | 検出 |
| W3 | TEST_DOUBLE の昇格 | TEST の writer に FACTORY の label を許す | 検出 |
| W4 | label の排他 | FACTORY の writer に TEST の label を許す | 検出 |
| W5 | 同一性の差し替え | backend の比較がどの writer にも true | 検出 |
| W6 | 同一性の差し替え | readiness が backend の比較を省く | 検出 |
| W7 | export による漏えい | provenance に writer の参照を入れる | 検出 |
| W8 | export による漏えい | APPROVED の集合を export する | 検出 |
| W9 | 順序 | real root の検査の前に承認を記録する | 検出 |
| W10 | label への後退 | entry が FACTORY の label で判断する | 検出 |
| W11 | package の export による漏えい | index から `isApprovedRuntimeValidationConfigWriter` を export する | 検出 |

11 件すべて検出した。

## 7. Policy と pin の確認

- `prep-policy.json` の SHA-256 は前後で `24366323…bff701755`。
- pin した 2 つの試験の SHA-256 は前後で一致し、`check.test.mjs` の hash の検査も pass した。
- pin した試験 `stage2b-entry-admission.test.ts` の `ctxFor`（`backend: undefined`）は `configWriter` を渡さない。省略可能な field なので、前と同じ NOT_VERIFIED になる（pass）。

## 8. B2 と runtime validation の拒否の証拠

- `stage2b-refusal-boundary.test.ts`（pin。B2 Smoke、CANDIDATE_RUN、単一使用の grant）は pass。
- `stage2b-entry-admission.test.ts`（pin。`executeRuntimeValidation` は今の rule の列で REFUSED）は pass。
- readiness の `network_isolation_configured` は、test の backend では前と同じ basis（`backend is not the real transport`）。本番の writer は test root から作れない（`private_root_shared_or_temporary`。config-writer の試験）。
- `PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED` は false のまま（boundary）。

## 9. 残る所見

| ID | 重さ | 内容 |
|---|---|---|
| — | P0 / P1 の後退 | なし |
| HDR-31 | P0（実行） | registry の置き場所と closed layout の矛盾（r4 §2.2）。未決 |
| 実行に対する P0 | P0 | r4 §3.2、§10 のまま（鍵が空、実行の定数が false、HD-0001 は実行を許可していない） |
| N-P1-4 | P1（WP6-4） | factory が entry（lease）を import すると循環になる。lease を葉の module に置く（r4 R4-C7）。WP6-1b で readiness と entry が factory を import したので、この制約は今は実際の依存になった |
| N-P1-5、N-P1-6、N-P1-7、N-P1-8 | P1 | r4 §3.3 のまま（WP6-4、HDR-28、WP6-5R） |
| P2-1b-1（新規） | P2 | `limaBackendUsesConfigWriter` が公開 API になった（`export *`）。真偽だけを返すので、writer にも authority にも届かない |
| N-P2-1 | P2 | 5c の延期（WP6-1a の L1） |
| N-P2-2 | P2 | 引数なしの `createNodeProcessPrimitive()`（HDR-32） |
| 限界 | — | 本番の writer は test root から作れないので、「APPROVED の writer を持つ backend」で readiness と entry が VERIFIED になる経路は、振る舞いでは試せない（文字列の検査と、mutation W6、W10 で確かめた）。同じ process の任意の code は防げない（HDR-18） |

## 10. 推奨

- **WP6-1b: GO（独立の review の後に閉じる）。** 承認された範囲の変更だけで、全部の試験と 11 件の mutation が通り、Policy、pin、B2 の gate と定数は不変。package の entry から届く module は増えていない。
- **WP6-2 以降: 未承認で、始めていない。** WP6-4 の前に、N-P1-4（lease の葉の module）を設計に入れる必要がある。
- **実行: NO-GO。**
