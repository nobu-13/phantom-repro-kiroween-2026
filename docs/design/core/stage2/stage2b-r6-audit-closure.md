# Stage 2B r6 Independent GitHub Audit: P0-1 / P0-2 の対応（PROPOSED・Policy 未適用・未実行）

状態: r6 は CONDITIONAL ACCEPT。この対応は code と試験だけ。live Policy は Stage 2A（`CORE_RUNNER_INTEGRATION_CODE_ONLY`、
`prep-policy.json` SHA-256 `b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b`）のまま変更していない。
承認の placeholder（`PENDING_HUMAN_APPROVAL_BY` / `_DATE` / `_RECORD`）は置き換えていない。Lima・VM・guest・Candidate・参照の
program は一度も実行していない。network と push は使っていない。

- 監査の対象: `136a243e41380ae3debcb6a82fc39e3e43bef43f`（r6）
- code の commit: `ac17d5b1f639af073b84113ac6559daef4d5c133`
- Policy 案: r7（basis の commit と pin した試験の hash だけが r6 と違う）

## P0-1 信頼できる readiness evidence

r6 の問題: `evaluateReadiness(facts)` は caller が渡した `{status: 'VERIFIED'}` をそのまま受け入れた。由来を確かめていなかった。

対応（`packages/runner-controller/src/runtime-validation-readiness.ts`）:

- preflight evidence は **発行された object** に限る。発行の記録は module 内だけの `WeakSet`。発行元は次の二つしかない。
  - `collectPreflightEvidence(ctx)` は origin `VERIFIER` を発行する。承認した verifier（下表）を自分で全部実行する。caller が渡すのは
    検査の対象の object だけで、事実は渡さない。対象の object も、それぞれの発行元が発行したものだけを認める（grant は `WeakSet`、
    registry と backend は `instanceof`、clock の reading は `isIssuedHostClockReading`、runtime の検証は `isRuntimeVerifiedOffline`）。
  - `issuePreflightEvidenceForTests` は origin `TEST` を発行する。使えるのは `src/testing/readiness-evidence-for-tests.ts` だけで、
    `test/boundary.test.ts` がこれを検査する。
- 普通の object（旧形式の facts、発行済みの形を真似た set、発行済み set の copy）は evidence ではない。どれも `evidence_not_issued`
  で NO-GO になる。発行済みの set と item は freeze してあり、後から `NOT_VERIFIED` を `VERIFIED` に書き換えられない。
- `evaluateReadiness(evidence, {allowTestOrigin})` が TEST evidence を受けるのは `allowTestOrigin` を付けたときだけ。
  既定では `evidence_origin_not_verifier` で NO-GO。
- verifier は caller が渡した digest や path を使わない。grant を発行した時点で検証に使った値（`runtimeValidationGrantBindings`、
  `runtime-validation-authorization.ts`）を読む。中身は signed payload と一致した expected、署名を検証した trust anchor の object、
  使った clock reading。grant の object 自体は変えていないので、`stage2b-refusal-boundary.test.ts` は変更なし（pin の hash も同じ）。
- 本番の admission `admitRuntimeValidation(ctx)` は evidence も root の path も受け取らない。evidence は自分で集め（VERIFIER のみ）、
  private data root は grant が署名された root を使い、その root に実際の `checkPrivateRuntimeRoot` を実行する。input に `evidence`
  や `readinessFacts` を紛れ込ませても無視される。
- evidence は一つの run に限る。grant の `runId` と evidence の `runId` が違えば `evidence_not_for_grant` で拒否する。
- `admitRuntimeValidationCore`（試験用。TEST evidence と root check の差し替えを認める）が出す admission は、本番の admission には
  ならない。将来の本番 entry `executeRuntimeValidation` は、本番以外の admission を `admission_not_production` と記録して拒否する。
  このため、自己申告の VERIFIED が実行の許可に変わる経路はない。entry 自体は今も常に `REFUSED`。

| preflight の item | verifier | 現在 |
|---|---|---|
| `policy_identity` | `verifyPolicyIdentity`: live Policy が Stage 2B の phase と scope で、human の承認の記録があり placeholder がない（byte 一致は check.test.mjs） | NOT_VERIFIED（live は Stage 2A） |
| `human_authorization` | `verifyHumanAuthorization`: 発行済みで未 claim の grant | grant がないので NOT_VERIFIED |
| `trusted_key` | `verifyTrustedKey`: `TRUSTED_OPERATION_KEYS` が 1 件、scope は `[RUNTIME_VALIDATION_1VM]` だけ、有効期間 7 日以内、grant を検証した anchor と同じ object | NOT_VERIFIED（空） |
| `trusted_clock` | `verifyTrustedClock`: adapter が OS の clock に bind され、grant が使った reading が発行済みで不確かさ 1000 ms 以内（HP-03-a、attestation ではない） | NOT_VERIFIED（bind されていない） |
| `nonce_registry` | `verifyNonceRegistry`: 署名された root にある `PrivateRunRegistry` を保持し、clock は初期化済み、grant の nonce をこの run で消費済み、`audit()` が空 | grant がないので NOT_VERIFIED |
| `node_archive` | `verifyNodeArchive`: `runtimeArchiveReadiness` が MET | NOT_VERIFIED（archive がない） |
| `lima_binary` | `verifyLimaBinary`: 実 transport と read-only host checks の `LimaBackend` が RUN preflight を PASS（version 2.2.1）、CLI の path を再検査 | NOT_VERIFIED（実 transport は作れない） |
| `guest_image` | `verifyGuestImage`: backend が使う image を再検査し、SHA-256 を読みながら計算して pin と署名値の両方に一致 | NOT_VERIFIED |
| `private_root` / `lima_home` | `verifyPrivateRoot`: 署名された root に `checkPrivateRuntimeRoot`、rule を二つの item に分ける。backend の Lima home と一致 | NOT_VERIFIED |
| `vm_limit` | `verifyVmLimit`: 承認値で maxVms = maxTrials = 1、実 RUN preflight で残った trial VM がない | NOT_VERIFIED |
| `resource_controls_available` | `verifyResourceControls`: guest Agent の digest が署名値と一致し、Agent が有効（`AGENT_EXECUTION_ENABLED = true`） | NOT_VERIFIED（Agent は無効） |
| `network_isolation_configured` | `verifyNetworkIsolationConfig`: render した instance config が `plain: true`、`networks: []`、`portForwards: []`、`mounts: []`、`propagateProxyEnv: false` | code から検査できる。backend がないと image の path がないので、collect では NOT_VERIFIED |
| `workload_identity` | `verifyWorkloadIdentity`: `packages/runner-controller/runtime-validation/workload.mjs`（仮の path、workload の review で確定）の digest が署名値と一致 | NOT_VERIFIED（file がない） |
| `evidence_collection_ready` | `verifyEvidenceCollectionReady`: review 済みの sanitized summary writer がある（`EVIDENCE_WRITER_AVAILABLE`） | NOT_VERIFIED（false） |

各 verifier は例外を `verifier_failed`（NOT_VERIFIED）に変える。現在の repository の状態は 15 item すべて NO-GO（試験で固定）。

## P0-2 実行前の readiness と実行後の acceptance の分離

- r6 の 16 item のうち、実行しないと示せない効果の item（`resource_limits`、`network_denial`、`cleanup_ownership`、
  `evidence_collection`）を preflight から外した。代わりに、実行前に検査できる「使えるか、設定されているか」の item を置いた。
- 実行後の item（`POST_EXECUTION_ITEMS`）: `resource_enforcement_effective`、`network_denial_effective`、
  `vm_lifecycle_and_cleanup`、`evidence_complete`、`runtime_acceptance`。
- 実行後の item を preflight evidence に入れると `post_execution_evidence_in_preflight` で NO-GO になる。
- `acceptRuntimeValidation(executionRecord, postEvidence)`（`runtime-validation-entry.ts`）は execution record を要求する。
  record を発行できるのは本番 entry だけで、その entry は拒否するので record は存在しない（`EXECUTION_RECORDS` に追加する code
  はなく、試験で固定）。結果は常に `NOT_ACCEPTED` / `execution_record_absent` で、実行後の 5 item はすべて `NOT_RUN`。
  実行前に VERIFIED になる経路はない。
- 初回の bootstrap の deadlock は解消した。preflight に実行後の効果を要求しないので、最初の run の前でも preflight の item は
  すべて検査できる。それでも、欠けている必須の preflight evidence は NO-GO のまま。

## 試験（すべて非実行。書き込みは OS の一時 directory だけ）

| command | 結果 |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test` | node:test 905 pass / 0 fail、Vitest 20 file pass、generator 55 pass |
| `node --test packages/runner-controller/test/` | 533 pass / 0 fail |
| `node tools/prep/check.mjs` | `PREP_STATIC_OK checks=95` |
| `node tools/prep/ci.mjs` | 130 pass、`PREP_CI_ENTRY_OK` |
| `node --test tools/b2-entry/test/` | 155 pass |
| `npm run test:b1` | 107 pass、2 skipped |
| `git diff --check` | 問題なし |

追加・書き換えた回帰試験:

- `stage2b-final-gate.test.ts`
  - 発行済み evidence だけが GO になる。自己申告の普通の object（旧形式、set の形、copy、空）は TEST 許可でも NO-GO。
  - item ごとの NOT_VERIFIED、欠落（MISSING）、空の basis、不正な status、未知の item、重複は NO-GO。発行済み set は変更できない。
  - 実行後の item は preflight evidence にならない。acceptance は実行の前には成立しない。
  - 現在の状態を verifier で集めると 15 item すべて NO-GO。
- `stage2b-entry-admission.test.ts`（pin した試験。書き換えたので hash が変わる）
  - admission の順序（readiness → root → claim の順で、claim が最後）。
  - 自己申告の値は admission を通らない。本番の admission は渡された evidence を無視する。TEST admission は本番 entry で
    `admission_not_production` になる。
  - verifier は grant の束縛を読み、registry の偽物や別の root の registry を拒否する。
  - 偽の grant と偽の admission は拒否する。実行後の acceptance はない。本番の admission の source が束縛されていることも検査する。
- `boundary.test.ts`: `issuePreflightEvidenceForTests` を名指しできるのは readiness module と `src/testing/` だけ。

mutation で確かめたこと（一時的に変更して試験を走らせ、元に戻した）: 未発行の拒否を外す、実行後の item の拒否を外す、本番で TEST を
許す、`admission_not_production` を外す、registry の root の照合を外す。どの変更でも試験が失敗した。

## Policy 案 r7（承認待ち・未適用）

| file | SHA-256 |
|---|---|
| `proposed-prep-policy.stage2b.r7.json` | `efa515d95fbd0544a2d0d7a8410b31b9c198a0493f012af82f7bafdba2bdf7c8` |
| `runtime-validation-one-vm.r7.patch`（5 file） | `6b03df5cb346a6da12c11729e5a8509da99e19533f031c6f32ddf152a4b6ffd0` |

r6 との違い:

- basis の `stage2bAuditClosureCommit`: `921f72e…` から `ac17d5b1f639af073b84113ac6559daef4d5c133` に変更。
  `prep-policy.json`、`check.mjs`、`check.test.mjs`、`authorization-migration.test.mjs` の 4 file。
- `RV_ENTRY_ADMISSION_TEST` の pin: `7bc7042b…` から `00e32974ced9c11a7f9cf19ded17f772fa32016c89247f37695e2c5ee7e22809` に変更し、
  pin の説明の comment も更新。
- `RV_PROPOSED_POLICY` は r7 の artifact を指す。
- `RV_REFUSAL_BOUNDARY_TEST`（`0bb18d1a…`）、Allowed 16 / Denied 114 / Exceptions 24、例外の文言はどれも r6 と同じ。
  例外の文言にある「evaluateReadiness returned GO」は、今は「verifier が発行した preflight evidence に対する GO」を意味する
  （関数の名前を残したので文言は変えていない）。

検証（`git archive HEAD` から作った一時 repository。終了後に削除した）:

- `check.mjs` から生成した Policy と、patch を当てた `prep-policy.json` が一致した。
- placeholder のまま当てると、`check.mjs` は exit 1、check.test は 128 pass / 8 fail で、適用できない状態になっている。
- 承認を模擬（`human` / `2099-01-01` / `HD-SIMULATED-FINALIZE-TEST`）した場合:
  - `check.mjs` 95 OK、check.test 136 pass、ci 136 pass、b2-entry 155 pass。
  - `verifyPolicyIdentity` は VERIFIED になる。placeholder のままなら NOT_VERIFIED。
- pin した試験を 1 行変更すると、どちらの試験でも check.test が失敗する。
- `git revert` した tree は base と同じで、2A の check.test は 130 pass。`git apply -R` の後に差分は残らない。
- workspace で `git apply --check` が通る。

r6 のときの大きな否定 mutation の set（136 件）は、今回は再実行していない。r7 の差分は basis、pin、path だけなので、pin の否定試験と
上の検証に絞った。

## 残る Human Gate

1. Policy r7 の承認の記録（`authorizedBy` / `date` / `approvalRecord`）。r6 は置き換えるので使わない。
2. GitHub の review branch への push の承認と実行（sandbox が `CONNECT 403` で止める。`136a243` も未 push）。
3. `TRUSTED_OPERATION_KEYS` への公開鍵の登録（`[RUNTIME_VALIDATION_1VM]` だけ、7 日以内）。
4. host-clock の OS への bind（`HOST_CLOCK_SOURCE_BOUND` / `TRUSTED_CLOCK_AVAILABLE`、HP-03-a）。
5. 外部の artifact: Node archive（`verifyNodeRuntimeAsset`）、Lima 2.2.1（archive の SHA-256 は人間が確認する。verifier が検査するのは
   CLI と version の行だけ）、guest image。
6. repository の外にある private data root と、`/private/tmp/prv2b[-id]` の Lima home。
7. workload の作成と review（path は仮置き）、guest Agent の有効化、sanitized evidence writer。いずれも Stage 2B Policy の下での別の変更。
8. 本番 entry（VM の作成）の code の review と、実行後の verifier（`POST_EXECUTION_ITEMS`）の設計と review。
