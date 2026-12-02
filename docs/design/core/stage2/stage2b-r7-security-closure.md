# Stage 2B r7 Final Security Closure（PROPOSED・Policy 未適用・未実行）

r7 の監査で、P0-1（信頼できる readiness evidence）と P0-2（実行前と実行後の分離）は ACCEPTED。残った二つを code と試験で
閉じた。live Policy は Stage 2A のまま（`prep-policy.json` SHA-256 `b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b`）。
承認の placeholder は残した。VM・Lima・network・push は使っていない。本番 entry は常に REFUSED。

- 監査の対象: `0fcae981dfc3b3fb742de75590304497ccbf4482`
- code の commit: `139a81aecf80f2ee4f3ce222a1b00636f621706c`
- Policy 案: r8（r7 との違いは basis の commit と artifact の path だけ）

## P0 Policy identity の束縛

r7 の問題: `verifyPolicyIdentity()` は phase、scope、承認の metadata を見るだけだった。live の Policy 全体が Human の承認した
artifact と同じかは確かめていなかった。

対応（`runtime-validation-readiness.ts`）。`verifyPolicyIdentity(repositoryRoot, grant)` は次を全部満たすときだけ VERIFIED を返す。

1. **全 byte の束縛（承認された Policy の SHA-256）。** live の `prep-policy.json` を一度だけ読み、その SHA-256 を計算する。
   - eim-v2 の manifest を計算し直し、その digest が grant の署名済み `integrityManifestDigest` と一致すること。
   - manifest の `prep-policy.json` の entry（TRUST_BOUNDARY）の SHA-256 が、読んだ byte の SHA-256 と一致すること。
   - eim-v2 の digest は Human が署名する RUNTIME_VALIDATION_1VM の payload に入っている。したがって、承認後の Policy の全 byte
     （basis を含む）の SHA-256 は、Human の署名で束縛される。
2. **内容の束縛。** basis（`implementationAuthorizationBasis`）を除いた Policy の canonical JSON の SHA-256 が
   `STAGE_2B_APPROVED_POLICY_CONTENT_SHA256` と一致すること。
   - 値は `f509c15a1af14d4f4fe89e493f237c87535bf7a07f155475211ce1dd537f414d`（r7 と r8 の artifact で同じ）。
   - phase、scope、Allowed、Denied、Exceptions、baseline など、basis 以外の全 field を覆う。
3. **basis。** key は `stage2bAuditClosureCommit`、`authorizedBy`、`date`、`approvalRecord` のちょうど四つで、この順。
   - commit は 40 桁の hex、`authorizedBy` は `human`、date は日付、`approvalRecord` は `HD-…`。
   - placeholder を含まないこと。

grant がなければ NOT_VERIFIED（`no issued grant: …`）。判定は純粋な関数 `checkPolicyIdentityBytes(bytes, boundSha256)` に分けた。

**循環の回避:**
- 内容の digest は basis を除いて計算する。basis は code の commit（この定数を含む）と承認の記録（code の後に書く）を名指すので、
  含めると循環する。
- 全 byte の SHA-256 は code に書かない。承認の後に Human が署名する authorization（eim-v2）で束縛する。
- 依存の向き: Policy の basis → code の commit。code → basis を除いた Policy の内容。署名 → Policy の全 byte。
  どこも閉じた輪にならない。

**承認の metadata が正しくても拒否する:** 試験では、攻撃者が file を変え、束縛する SHA-256 も合わせた場合を想定した。この場合でも
次のどの変更も `policy content is not the approved Stage 2B content` で拒否する。
- Allowed の追加、削除、並べ替え
- Denied の削除、追加、並べ替え
- 例外の追加、削除、文言の変更、path の拡大、`exceptionAllowed` の拡大
- baseline、Node の最小 version、MCP、top-level の key の追加、`productImplementationAuthorized` の型

## P1 VM 構成の束縛

r7 の問題: preflight は render した構成の文字列を検査したが、VM を作るときに使われる file がその構成と同じだという束縛がなかった。

対応:

- `bindInstanceConfig(imagePath, configDir)`（`lima-backend.ts`）は、束縛を発行する唯一の関数。
  - 構成をその場で render し、隔離の行（`REQUIRED_ISOLATION_LINES`: `plain: true`、`networks: []`、`portForwards: []`、
    `mounts: []`、`propagateProxyEnv: false`）を確かめる。
  - 内容の digest（`instanceConfigDigest`、UTF-8 byte の `sha256:`）と、path を記録した frozen object を発行する（WeakSet）。
  - caller が渡す文字列や digest は受け取らない。
- `LimaBackendOptions.configBinding` を持つ backend の動作:
  - preflight: `instanceConfigBindingRules` が束縛を検査する。発行済みであること、path が一致すること、render し直した digest が
    一致すること、writer が認可されていること。
  - `createTrialVm`: VM を作るたびに、次の順で検査する。
    1. 束縛の規則を確かめ、render した文字列の digest が束縛の digest と同じこと。
    2. 書き込む。
    3. writer の `publishedDigest(configPath)`（writer 自身が identity と内容を確かめた read-back）が束縛の digest と同じこと。
    4. `create` の command を出す。
  - 違えば `config_changed_since_binding`、`config_path_not_bound`、`config_writer_not_authorized`、`config_written_not_bound`
    のいずれかで拒否する。`create` の command は出さない。
  - `configBinding: undefined` を明示した場合も拒否する。束縛のない backend は B2 の動作のまま。
- **writer の認可**（新しい `config-writer-authority.ts`）:
  - `TEST_DOUBLE` は `src/testing/` だけが登録する。
  - `APPROVED`（本番の writer）を追加する code は src にない。このため、本番の evidence も本番の admission も VM の作成に届かない。
  - `PrivateVmConfigWriter` に `publishedDigest` を追加した。所有している file の identity と内容を確かめ直してから digest を返す。
- **実行の要求への束縛:**
  - preflight の `network_isolation_configured` は、束縛された backend、render し直した digest の一致、`APPROVED` の writer を要求する。
  - VERIFIED のときだけ、その digest が evidence の `vmConfigDigest` に入る。digest のない evidence は `vm_config_digest_absent`
    で NO-GO。
  - admission は `vmConfigDigest` を持つ。
  - `checkVmCreationBinding(admission, backend)` は VM 作成の直前に実行する検査。backend の束縛の digest と admission の digest が
    一致すること、束縛の規則、本番の admission なら `APPROVED` の writer を要求する。
- **残る TOCTOU:** read-back の後、`limactl` が file を読むまでの間に、同じ user の権限を持つ process が file を置き換えることは
  防げない。directory は 0700 の private directory で、writer の記録（owned record）が置き換えを後で `REPLACED` として検出する。

## 試験（非実行）

| command | 結果 |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test` | node:test 913 pass / 0 fail、Vitest 371 pass、generator 55 pass |
| `node tools/prep/check.mjs` | `PREP_STATIC_OK checks=95` |
| `node tools/prep/ci.mjs` | 130 pass |
| `node --test tools/b2-entry/test/` | 155 pass |
| `npm run test:b1` | 107 pass、2 skipped |
| `git diff --check` | 問題なし |

新しい `test/stage2b-identity-binding.test.ts` の 8 試験は、OS の一時 directory に test-root の registry を作るだけで、
`WRITING_TESTS` に登録した。
- P0 の試験:
  - 内容の digest が artifact と一致し、承認後の byte は自分の SHA-256 でだけ VERIFIED になる。
  - 内容の mutation 16 種と basis の mutation 6 種を拒否する。
  - 書式だけを変えた byte は全 byte の束縛で拒否する。
  - 署名済みの eim-v2 と一致しない場合、grant がない場合、grant の copy を渡した場合を拒否する。
- P1 の試験:
  - 束縛の発行。
  - 作られた VM が読む file は、束縛の digest どおりに published された file だけで、それ以外の path はない。
  - 拒否する場合: 未登録の writer、look-alike の束縛、`undefined` の束縛、別の image や directory の束縛、書き込み後の改ざん、
    read-back のない writer。どれも `create` は 0 回。
  - admission の digest と backend の束縛の照合。
  - 本番の writer を承認する code がないこと。
  - 「束縛の検査 → 書き込み → read-back → create」の順序。

code の mutation 10 件（内容の digest、全 byte の SHA、eim の照合、basis の key、read-back、writer の認可、preflight の束縛、
admission の digest、evidence の digest、`APPROVED` の要求）は、どれも試験が失敗した。pin した二つの試験は変更していない
（`00e32974…`、`0bb18d1a…`）。

## Policy 案 r8（承認待ち・未適用）

| file | SHA-256 |
|---|---|
| `proposed-prep-policy.stage2b.r8.json` | `24a04587a9ec56a812c2e03095471a8eaa17504f8b96286715b6451774eb596d` |
| `runtime-validation-one-vm.r8.patch`（5 file） | `d49ce6e3afa02628632a116d2bac74f02d51fd300c2a3dc22445a8f871276ad6` |

r7 との違い:
- `stage2bAuditClosureCommit` を `139a81aecf80f2ee4f3ce222a1b00636f621706c` に変更（4 file）。
- `RV_PROPOSED_POLICY` は r8 の artifact を指す。
- pin、Allowed 16 / Denied 114 / Exceptions 24、例外の文言は同じ。
- r8 の内容の digest は code の定数と一致する。

検証（一時 repository。終了後に削除した）:
- `check.mjs` から生成した Policy と一致した。
- placeholder のままなら `check.mjs` は exit 1、check.test は 128 / 8 fail。
- 承認を模擬すると、check 95、check.test 136、ci 136、b2-entry 155 が通り、`checkPolicyIdentityBytes` は VERIFIED になる。
  模擬の承認での全 byte の SHA-256 は `fe610d54…`。本物の承認の値では別の SHA-256 になる。
- pin した試験をそれぞれ 1 行変更すると check.test が失敗する。
- `git revert` した tree は base と同じで、2A の check.test は 130 pass。`git apply -R` の後に差分は残らない。
- workspace で `git apply --check` が通る。

開いた判断: 新しい `stage2b-identity-binding.test.ts` は pin していない（最小の変更にするため）。pin するなら、r9 で
`RV_*_TEST` を一つ追加する。

## 残る Human Gate

1. Policy r8 の承認の記録（`authorizedBy` / `date` / `approvalRecord`）。r7 は置き換えるので使わない。
2. 承認の後、Human が RUNTIME_VALIDATION_1VM の authorization に署名する。その `integrityManifestDigest` が承認後の Policy の全 byte
   を束縛する。署名の前に、Human は承認後の `prep-policy.json` の SHA-256 を記録して照合する。
3. GitHub への push の承認と実行（sandbox は 403。`136a243` 以降どれも push していない）。
4. 本番の VM config writer の承認（`APPROVED_CONFIG_WRITERS`、`production_vm_config_write` の例外）。それまで VM の作成には届かない。
5. `TRUSTED_OPERATION_KEYS` の公開鍵、host-clock の bind（HP-03-a）。
6. Node archive、Lima 2.2.1、guest image、private data root、Lima home。
7. workload（path は仮置き）、guest Agent の有効化、sanitized evidence writer。
8. 本番 entry（`checkVmCreationBinding` を VM の作成の直前に呼ぶこと）の review と、実行後の verifier の設計。
9. 新しい試験を pin するかどうか。
