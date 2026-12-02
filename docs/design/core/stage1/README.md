# Stage 1 Policy migration: `CORE_GENERATOR_CODE_ONLY`(ACTIVATED 2026-11-09)

状態: ACTIVATED。人間の判断 `CORE_GENERATOR_CODE_ONLY_CONDITIONALLY_AUTHORIZED`（2026-11-09）で、D1（合成参照の作成）、basis の `9203039` への更新、検証条件を満たした後の有効化が承認された。
以下 §1〜§11 は提案時（基点 `568fb59`）の記録で、そのまま残す。有効化で変えた点は §0 に書く。
作成: 2026-11-08、基点 HEAD `568fb59`。出典: `../policy-migration-proposal.md` 段階1、`../architecture-and-trust-boundaries.md` §3・§5。

## 0. 有効化の記録（2026-11-09、基点 HEAD `9203039`）

| file | 内容 | SHA-256 |
|---|---|---|
| `core-generator-code-only.patch` | 提案の差分（変更していない） | `973a4b3282b4254c0aec31ec64074d765a9333ff7abee615883a336a5319a75b` |
| `proposed-prep-policy.json` | 提案の Policy（変更していない） | `fe1d860d424d47728052debc9629c293a5a96f47c01ab13e5db7debcfe14bc93` |
| `core-generator-code-only.r2-activated.patch` | 実際に有効化した差分（5 file、空の context 行は空行。`git apply` で staged tree を byte 一致で再現することを確認） | `7f6652150b5482729cef6e46d176b5d9085112ede2a1ed186d1d1cad2071aec1` |
| `../../../../prep-policy.json` | 有効化後の Policy | `597508ec87cd64985ee02699b0ad444432ba0782fc6da191b09ebdf8a465b3bf` |

手順と結果:
1. `git apply --check core-generator-code-only.patch`（HEAD `9203039`）: OK。5 file とも clean に当たった。
2. 適用直後の `prep-policy.json` と `proposed-prep-policy.json`: `cmp` で byte 一致。凍結 fixture の SHA-256 は `ac73b538…f35ab98c`（変更前の `prep-policy.json` と一致）。
3. 人間が承認した basis の更新だけを加えた（rev2）。提案 Policy との差は次の2行だけ:
   - `coreDesignProposalCommit`: `568fb599…` → `9203039087e3af975669b3b23200adbd72d7feea`
   - `date`: `2026-11-08` → `2026-11-09`
   - 同じ値を `tools/prep/check.mjs`・`tools/prep/check.test.mjs`・`tools/b2-entry/test/authorization-migration.test.mjs` に入れた。key 名は変えていない。
   - 試験を2件足した: 提案時の basis（`568fb59`・2026-11-08）を丸ごと、または commit だけ戻したものを拒否する。日付 `2026-11-10` も拒否する。
4. Allowed 18件・Denied 94件（既存81件を同じ順で残し、13件を追加）・例外3件は提案から変えていない。
5. `ci.mjs` の60秒上限への対応（上限は変えていない）:
   - 原因: `check.test.mjs` の `copy()` が、約1200回の試験ごとに kit（約70 file）を `fs.cpSync` で読み直していた。system 時間が大半だった（変更前 52.3 s、user 5.5 s / sys 43.3 s）。
   - 対応: 同じ item・同じ filter の内容を process ごとに1回だけ読み、試験ごとに新しい一時 directory へ書く。各試験は今までどおり独立した完全な複製を受け取る。kit に symlink などの想定外の entry があれば失敗する。
   - 網羅性: 試験を1件追加した。新しい複製と `fs.cpSync` の複製が、entry・byte・file mode で一致し、どちらも checker を通ることを確かめる。試験の削除・省略は無い。
   - 結果: `node --test tools/prep/check.test.mjs` 32.6 s（124 pass）、`node tools/prep/ci.mjs` 31.4 s。
6. 結果（作業 tree、2026-11-09、Node v26.8.1、macOS arm64）:

| コマンド | 終了コード | 結果 |
|---|---|---|
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95` |
| `node --test tools/prep/check.test.mjs` | 0 | 124 pass / 0 fail（既存116＋提案7＋複製の同値1） |
| `node tools/prep/ci.mjs` | 0 | `PREP_CI_ENTRY_OK`、31.4 s |
| `node --test tools/b2-entry/test/` | 0 | 155 pass |
| `npm test` | 0 | node:test 804 pass、Vitest 371 pass（20 file） |
| `npm run typecheck` | 0 | OK |
| `git diff --cached --check` | 0 | OK |

7. 境界の負の試験。`git archive HEAD` に rev2 を当てた一時 repository で、違反を1つずつ置き、`Core Generator` の試験を実行した。

| 置いた違反 | 結果 |
|---|---|
| `node:child_process` の import | fail 1 |
| 動的 `import()` | fail 1 |
| `process.env` | fail 1 |
| `fetch(` | fail 1 |
| repository 外への symlink | fail 1 |
| generator の `package.json` | fail 1 |
| generator の `node_modules` | fail 1 |
| root `test` script の追加の拡大 | fail 1 |
| Allowed への `generated_candidate_execution` の追加 | `check.mjs` exit 1（`preparation_scope_changed`） |
| 提案時の basis（`568fb59`・2026-11-08）へ戻す | `check.mjs` exit 1（`preparation_scope_changed`） |
| 対照: 違反の無い `export const ok = 1;` | fail 0 |

8. 変更した file は、提案の5 file（`prep-policy.json`、`tools/prep/check.mjs`、`tools/prep/check.test.mjs`、`tools/b2-entry/test/authorization-migration.test.mjs`、`tools/prep/fixtures/phantom-studio-client-ui-code-only-prep-policy.json`）と、この記録だけ。`ci.mjs`・`package.json`・lockfile・workflow・`apps/studio` は変えていない。

| file | 内容 | SHA-256 |
|---|---|---|
| `core-generator-code-only.patch` | 適用する正確な差分（5 file） | `973a4b3282b4254c0aec31ec64074d765a9333ff7abee615883a336a5319a75b` |
| `proposed-prep-policy.json` | 適用後の `prep-policy.json`（patch適用結果とbyte一致を確認済み） | `fe1d860d424d47728052debc9629c293a5a96f47c01ab13e5db7debcfe14bc93` |

patchの空のcontext行は空行で書いている（`git diff --check` のため）。`git apply` はそのまま受け付ける（確認済み）。

## 1. Version と scope

- `schemaVersion` 1（不変）、phase `core-generator-code-only`、scope `CORE_GENERATOR_CODE_ONLY`。
- basis: `{coreDesignProposalCommit: 568fb59957d94d6686fcb1e757d6bffbbea9cdb0, authorizedBy: human, date: 2026-11-08}`。
  未決: basis を、この文書を含む commit に変えたい場合は patch を作り直す。
- `minimumNodeMajor`・`newWorkspaceMcpServersAllowed`・`baselineSha256` は不変。

## 2. candy-counter の参照実装の所在（監査結果）

**repositoryに、candy-counter の権威ある参照実装は存在しない。**

- `packages/synthetic-cli/fixtures/candy-counter.fixture.json` は人間が書いた合成fixture。`fixtureNotice` に「アプリ・Runner・process・VMは何も作っていない」とある。
- `candidate.files[0]`（`src/candy-counter-phantom.js`）は digest だけで、中身は同梱されていない（`transformationRecord`:「候補生成器は使っていない。ファイルの中身は同梱しない」）。
- `changeSet` の candy-counter 1.0.0 / 1.1.0 は架空の依存。artifact digest は手書きの値で、対応するsourceは無い。
- repo直下の未追跡 `candy-bundle/` は人間の出力とみられ、読んでいない。参照実装として扱わない。

このため Stage 1 は `candidate_reference_fixture_authoring` を含む。
- `packages/candidate-generator/fixtures/reference/` に、架空の candy-counter 1.0.0・1.1.0 と、それを使う最小の利用側を手書きする。
- 合成であることを各fileに明記し、実行しない（`reference_fixture_execution` denied）。
- これは「原物」の代役であり、生成物ではない。生成物として数えない。

**人間の判断 D1**: この合成参照の作成を承認するか。代わりに公開OSSの特定の版を参照にするなら、取得は network を要するので Stage 1 の外になる。

## 3. 独立性の定義（Stage 1 で実装する契約）

file hash の不一致だけでは独立と主張しない（`independence_claim_from_digest_only` denied）。Candidate が独立と判定されるのは、次の全てを満たすときだけ。

1. **生成入力の固定**: generator id・版・code digest、承認済み ReproContract の digest、参照 snapshot の digest、generator 設定の digest を記録する。同じ入力からは byte 一致の manifest を再生成できる（再現性の試験）。
2. **由来の宣言**: Candidate の各fileは、`generated`（generator の変換規則と、契約から抽出した spec から作られた）か `declared_public_dependency`（DependencyPin で固定）のどちらか。参照 snapshot 由来の file・断片は許さない。
3. **構造的な非複製**: 参照 snapshot との完全一致だけでなく、正規化した token 列の一致区間（長さの上限は実装時に固定し、試験で示す）を検出したら `non_independent_candidate`。
4. **依存の明示**: import specifier を静的に読み（実行しない）、宣言外の参照・参照 snapshot への path・絶対 path は拒否する。
5. **traceability**: 参照のどの範囲を読んで、どの spec 項目を作ったかを provenance に記録する（読んだ範囲 ≠ 出力した内容）。

限界: 以上は静的・構造的な主張で、挙動の対応ではない。挙動の対応は Runner と Verifier の実測（Stage 3・4）でしか示せない。

## 4. Allowed / Denied

### Allowed（18件、新規）
`authorization_policy_migration`、`previous_policy_freezing`、`candidate_generator_interface`、`candidate_generator_input_validation`、
`candidate_generator_deterministic_transformation`、`candidate_generator_artifact_manifest`、`candidate_generator_provenance`、
`candidate_generator_independence_checks`、`candidate_generator_admission_decision`、`candidate_reference_fixture_authoring`、
`verifier_core_public_api_consumption`、`candidate_generator_unit_tests`、`generator_test_tempdir_io`、
`root_test_script_generator_inclusion`、`root_typecheck_script_generator_inclusion`、`candidate_generator_documentation`、
`next_human_gate_proposal_documentation`、`kiro_development_evidence`。

Studio の Allowed 26件は引き継がない（§6）。

### Denied（94件）
現行の81件を同じ順で全て残し、13件を末尾に追加する。

| 追加した denied | 意味 |
|---|---|
| `generated_candidate_execution` | 生成物の実行 |
| `generated_candidate_import_or_evaluation` | 生成物の import・require・eval |
| `reference_fixture_execution` | 合成参照の実行 |
| `generator_model_or_api_connectivity` | model・API への接続 |
| `reference_source_copy_as_generated_candidate` | 参照の複製を生成物と称すこと |
| `independence_claim_from_digest_only` | hash だけで独立を主張すること |
| `generator_input_outside_declared_fixtures` | 宣言した fixture の外を読むこと |
| `generator_write_outside_test_tempdir` | 試験用の一時 directory の外へ書くこと |
| `candidate_admission_as_execution_permission` | admission を実行許可として扱うこと |
| `generated_candidate_promotion_to_verified_or_shareable` | 生成物を検証済み・共有可へ格上げすること |
| `apps_studio_change` | `apps/studio` の変更 |
| `packaging_or_distribution` | packaging・配布 |
| `protected_or_ignored_path_access` | 保護対象・ignore 対象 path への access |

### denied item の例外（3件、完全一致だけを受け付ける）
1. `candidate_generator`
   - 許すもの: 上の生成器10項目。
   - paths: `packages/candidate-generator/**` だけ。
   - 入力は `packages/candidate-generator/fixtures` だけ、出力は試験用の一時 directory だけ。
   - 生成物は data であり、実行・import・評価しない。
2. `ci_workflow_or_root_test_script_integration`:
   - `test` の末尾に ` && node --test "packages/candidate-generator/test/**/*.test.ts"` を追加する。
   - `typecheck` の末尾に ` && tsc -p packages/candidate-generator/tsconfig.json` を追加する。
3. `root_npm_script_change_beyond_synthetic_cli_inclusion`: 2と同じ2つの値だけ。

`automatic_phantom_generation`・`child_process_spawn`・`network_access`・`runner_*`・`lima_*`・`measured_*`・`sharing`・`dependency_addition`・
`package_lock_change`・`ui`・`git_push`・`pr_merge`・`task_a_verifier_or_contract_change` には例外を付けない。

## 5. checker の変更（`tools/prep/check.mjs`）

- `CORE_GENERATOR_CODE_ONLY_AUTHORIZATION` を追加し、`AUTHORIZATIONS_BY_PHASE` の live な phase をこれに置き換える。
- `PHANTOM_STUDIO_CLIENT_UI_CODE_ONLY_AUTHORIZATION` を `RETIRED_AUTHORIZATIONS_BY_PHASE` へ移す。
  凍結 fixture は `tools/prep/fixtures/phantom-studio-client-ui-code-only-prep-policy.json` で、現行 `prep-policy.json` と byte 一致する（SHA-256 `ac73b538…f35ab98c`）。
- 照合の関数（`authorizationMatchesPolicy`・`retiredAuthorizationMatches`・`deniedExceptionsMatch`）は変更しない。完全一致の規則は今までどおり。
- `checkPreparation` の検査項目数（95）は変わらない。

## 6. 振る舞いが変わる点

有効化すると、Studio の権限が失効する。

- `apps/studio` の変更、Studio の Electron 起動・Playwright GUI E2E（`child_process_spawn` の例外）、macOS packaging、承認済み依存の install は、どれも許可されなくなる。
- Studio を再び変更・試験するには、別の migration が必要。
- Studio の `capabilities.ts` などの文言は、旧 scope 名を指したまま残る。`apps_studio_change` が denied なので直せない。表示する内容（generator `NOT_AUTHORIZED` 等）は Studio の観点では正しいまま。
- root の `npm test` は引き続き Studio の Vitest を含む（script の追加だけで、削除はしない）。
- CI（`verify.yml`）は変更しない。script を追加した後は、CI が generator の試験も実行する。

## 7. 試験（`tools/prep/check.test.mjs`、7件の追加と3件の更新）

新しく開く境界の負の試験:
- **範囲の検査:** 81件を順番どおり残していること、13件の追加、例外3件の範囲、Studio の例外を引き継がないこと、script が1つの追加だけであること、Allowed に実行・process・network・model・Runner・VM・measured・share・packaging・push の名前が無いこと。
- **完全一致の検査:** 全 Allowed・全 Denied を1件ずつ追加・削除したもの、例外の削除・重複・付け替え・拡大（paths を `**`・`packages/**`・`apps/studio/**` 追加・`..` へ変えたもの）、Studio の `child_process_spawn` 例外の持ち込み、scope・phase・basis の変更、他の scope との和集合を、全て拒否する。
  - 網羅的な照合は、checker 自身の関数を使って memory 上で行う。
  - 代表10件は、file を使う `checkPreparation` まで通して確かめる。
- **package.json の検査（live のときだけ）:** 2つの script 値以外を変えていないこと、workspaces 不変、lockfile の SHA-256 不変、`verify.yml` 不変、`apps/studio/package.json` の依存不変、generator に `package.json` と `node_modules` が無いこと。
- **静的境界:**
  - 検出する語句: `child_process`、`node:net/http/https/http2/dgram/dns/tls/vm/worker_threads/cluster/inspector`、`fetch(`、`XMLHttpRequest`、`WebSocket`、`eval(`、`new Function`、動的 `import(`、`require(`、`process.env/binding/dlopen/kill`、`homedir(`、`.phantom-private`・`.prep-private`・`candy-bundle`・`.ssh`・`.aws`、`limactl`。
  - 検出器の単体試験（違反15件、正常5件）と、`packages/candidate-generator/**` の全 code file および symlink の検査（live のときだけ）。

既存の保護の回帰試験:
- current state の試験を Core Generator 用に置き換えた。凍結 fixture の比較に Studio の記録を加えた。
- Studio の完全一致の試験は「退役した記録は、どんな注入をしても拒否される」の試験に変えた（`uib` / `fromUi` の builder、7件の例外それぞれ）。
- Studio の凍結 fixture の SHA-256、退役した記録との完全一致、再有効化の拒否（そのままの複写、byte 一致の fixture の複写、拡大、和集合、Core Generator の例外の持ち込み）を確かめる。
- `tools/b2-entry/test/authorization-migration.test.mjs`: live の phase・scope・basis の期待値だけを更新した。B2 Entry の harness は引き続き `PHASE_NOT_B2_ENTRY_CLOSURE` で拒否する。

## 8. 検証結果（有効化していない）

検証した場所: `git archive HEAD` で作った一時 repository（`/tmp/phantom-stage1-*`）に patch を当て、提案 Policy を有効にした状態。作業 tree の Policy は変えていない。

| コマンド | 結果 |
|---|---|
| `node tools/prep/check.mjs` | `PREP_STATIC_OK checks=95` |
| `node --test tools/prep/check.test.mjs` | 123 pass / 0 fail（既存116＋追加7）、46.9 s |
| `node tools/prep/ci.mjs` | `PREP_CI_ENTRY_OK`（exit 0） |
| `node --test tools/b2-entry/test/` | 155 pass |
| `git diff --check` | OK |
| 意図的な違反（一時 repository に置いて、試験後に削除） | `child_process` の import、動的 `import()`、repository 外への symlink、generator の `package.json`。どれも試験が fail した |
| 作業 tree の HEAD へ `git apply --check` | OK |
| 別の一時 repository へ適用 | 検証した tree と `tools/` が一致し、`prep-policy.json` が `proposed-prep-policy.json` と byte 一致した |

注意: `ci.mjs` は `check.test.mjs` に60秒の上限を付けている。この端末では、変更前の作業 tree でも51.0 s かかった（以前の記録は約22 s）。
提案の後は46.9 s。上限との差が小さいのは変更前からの状態だが、遅い CI runner では timeout になり得る。

## 9. セキュリティ上の影響

- 新しく許すのは、`packages/candidate-generator/**` での決定的な code と、試験用の一時 directory への書き込みだけ。
- 実行・process・network・model・Runner・VM・measured・share・packaging・push・merge は、全て denied のまま。
- 生成器の出力は、未信頼の data として扱う。静的境界の試験は「生成器の code が実行の手段を持たない」ことを示すだけで、runtime の隔離を証明しない。
- 独立性の判定は、構造的・静的な主張にとどまる（§3 の限界）。
- `verifier_core_public_api_consumption` は Task A の公開 API を読むことだけを許す。契約の変更（`task_a_verifier_or_contract_change`）は denied のまま。
- Studio の権限は失効する（§6）。権限の範囲は狭くなり、広くなるものは無い。

## 10. 有効化の手順（人間が承認した後）

```sh
git apply --check docs/design/core/stage1/core-generator-code-only.patch
git apply docs/design/core/stage1/core-generator-code-only.patch
cmp prep-policy.json docs/design/core/stage1/proposed-prep-policy.json
shasum -a 256 tools/prep/fixtures/phantom-studio-client-ui-code-only-prep-policy.json   # ac73b5386675c997fe46aca38f5e0d56784b8b433ce028b9b1a87a33f35ab98c
node tools/prep/check.mjs && node --test tools/prep/check.test.mjs && node tools/prep/ci.mjs && node --test tools/b2-entry/test/
npm test && npm run typecheck && git diff --check
git add prep-policy.json tools/prep/check.mjs tools/prep/check.test.mjs tools/b2-entry/test/authorization-migration.test.mjs tools/prep/fixtures/phantom-studio-client-ui-code-only-prep-policy.json
git commit -m "chore: migrate authorization to Core Generator code only"
```

root の `package.json` の script は、この commit では変えない。generator の package と同時に追加する（checker は変更前と変更後のどちらの値も受け付ける）。

## 11. Rollback

- 有効化の commit の前: `git checkout -- prep-policy.json tools/prep/check.mjs tools/prep/check.test.mjs tools/b2-entry/test/authorization-migration.test.mjs` を実行し、`tools/prep/fixtures/phantom-studio-client-ui-code-only-prep-policy.json` を削除する。
- 有効化の commit の後: その commit を `git revert` する。Studio の scope が live に戻る。
  - generator の code を既に追加していた場合、`packages/candidate-generator/` と script の追加を先に revert する。Studio scope の checker は、その script 値を受け付けないため。
- 凍結した record は削除しない。B2 以前の記録と同じく、履歴として残す。
