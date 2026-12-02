# Stage 2B Policy r4 監査指摘の対応（audit closure）

状態: live Policy は Stage 2A のまま（`prep-policy.json` SHA-256 `b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b`）。
開始 HEAD `951ea9b`、code `9672e99abcd36d34418314721a74089a95d7a87f`。何も実行していない。

## 1. 許可する実行の操作は production code で強制されているか

結論: **全ては強制されていない。** 現在の production code は全ての実行を拒否する（入口が無い・定数が false）。r4 の例外は、まだ無い
`RUNTIME_VALIDATION_1VM` の入口を書くことを許すもので、その入口が下の部品を必ず使うことは Policy の文では保証できない。

| 例外の文の条件 | code での強制 | 状態 |
|---|---|---|
| VM 1台 | 認可の `maxVms = maxTrials = 1`、`STAGE_2B_APPROVED_LIMITS` と完全一致、B2 backend の同時1台 | 強制（部品） |
| 署名した単一使用の認可、durable な消費 | `authorizeRuntimeValidationCore`、registry の `RUN_REGISTERED_AT`、`claimRuntimeValidationGrant` | 強制（部品）。本番の鍵は空 |
| 合成の workload だけ、Candidate / 参照は不可 | payload は `workloadDigest` だけで Candidate の欄を持たない。`executeCandidateRun`・`createCandidateGuestAgent` は常に拒否 | 強制（拒否は behavior の試験） |
| B2 Smoke は拒否のまま | `executeOneVmSmoke` は retired、`executeOneVmSmokeAsync` は AUTHORIZATION で拒否（`TRUSTED_HUMAN_AUTHORIZATION_KEYS` は r4 でも変更不可の path） | 強制（behavior の試験） |
| 上限の適用と読み戻し、network deny | guest Agent（`AGENT_EXECUTION_ENABLED = false`） | 部品のみ（無効） |
| `evaluateReadiness` が GO の時だけ | 判定の関数のみ。入口が無い | **未強制** |
| private root / LIMA_HOME の検査 | `checkPrivateRuntimeRoot` のみ。入口が無い | **未強制** |
| 人間が macOS Terminal で、Kiro は起動しない | code では強制できない（手順） | **強制不可** |

対応: Candidate run・B2 Smoke・grant の単一使用の behavior の試験（§2）を r5 で SHA-256 固定にし、Stage 2B が live の間は変更に別の Policy
migration を要するようにした。未強制の3行は、Stage 2B の code の review の受け入れ条件（入口が `claimRuntimeValidationGrant`・`evaluateReadiness`・
`checkPrivateRuntimeRoot` を VM の操作の前に通すこと、その試験）として残る。

## 2. 公開の入口を呼ぶ behavior の試験

`packages/runner-controller/test/stage2b-refusal-boundary.test.ts`（3件、SHA-256 `0bb18d1aef90a59de20dcba1385dba945584a4d33f1629e66d5c0df5597a7a88`）:
- 試験の鍵で正しく署名した `CANDIDATE_RUN` の envelope と実際の 24 trial の plan: `executeCandidateRun` は REFUSED、`verifyCandidateAuthorization` は REFUSED、
  `createCandidateGuestAgent` は refused で、転送も staging の書き込みも0回。
- 試験の鍵で正しく署名した `B2_SMOKE_1VM` の envelope: `executeOneVmSmoke` は REFUSED、`executeOneVmSmokeAsync` は AUTHORIZATION で
  `trust_anchor_absent`、private root は空のまま。
- `RUNTIME_VALIDATION_1VM`: 拒否した試行は nonce を消費せず grant にならない。grant は registry の commit と読み直しの後にだけ存在し、
  1回だけ claim でき、複製は claim できない。同じ envelope の2回目は `nonce_replayed`。`CANDIDATE_RUN` の payload は拒否。

## 3. `authorizedBy: human` と日付

r4 の basis `{authorizedBy: human, date: 2026-11-09}` は提案の作成日で、Human の承認の記録ではなかった（指摘のとおり）。r5:
- basis は `{stage2bAuditClosureCommit: 9672e99…, authorizedBy: PENDING_HUMAN_APPROVAL_BY, date: PENDING_HUMAN_APPROVAL_DATE, approvalRecord: PENDING_HUMAN_APPROVAL_RECORD}`。
- `check.mjs` は basis に `PENDING_HUMAN_APPROVAL` を含む Policy を authorization として認めない。r5 をそのまま適用すると `check.mjs` は
  exit 1（`preparation_scope_changed`）。提案が承認済みとして通ることはない。
- live の時、`check.test.mjs` は `authorizedBy === 'human'`、`date` が `YYYY-MM-DD`、`approvalRecord` が `HD-…` であることを検査する。
- 承認の時: 人間が記録した日付と decision id で、5 file の3つの placeholder だけを置き換える（Kiro が行い、hash を報告して review を受ける）。
  一時 repository での模擬（値は試験用の `2026-11-10` / `HD-SIMULATED-FINALIZE-TEST`、承認ではない）で check 95・check.test 136・ci・b2-entry 155 が通る。

## 4. durable な nonce の消費の順序

`authorizeRuntimeValidationCore` の順序（code と試験で確認）:
1. 全ての検査（鍵の scope、時計の reading と registry の high-water mark、署名、binding、有効期間）。拒否なら何も書かない。
2. `beginRun(runId, nonce, reading)`: disk から読み直して判定し、`RUN_REGISTERED_AT`（nonce と時刻）を1行で append、fsync、大きさの確認、
   head file の更新。その後に run directory を作る。
3. registry を読み直し、nonce と mark の記録を確かめる。確かめられなければ拒否。
4. ここで初めて grant を返す。grant は `claimRuntimeValidationGrant` で1回だけ claim できる。

VM の作成: 今は VM を作る code が無い。Stage 2B の入口は、claim が成功した後にだけ VM を作ること（上の §1 の受け入れ条件）。
実行の開始後に再利用できる認可は無い: nonce は commit 済み、grant は claim 済み。消費の後の crash は nonce を消費済みのまま、run を未完了として
残し、registry の audit が recovery まで次の run を拒否する。途中で切れた append は開く時に捨てられ、nonce は消費されない（試験済み）。

## 5. r4 からの変更（r5、未適用）

| artifact | SHA-256 |
|---|---|
| `proposed-prep-policy.stage2b.r5.json` | `dbca0edcc56e922d66f48ed3a733876fd198b4b5a69265aaacf7a0990c718373` |
| `runtime-validation-one-vm.r5.patch`（5 file、+716 / −100） | `031e45cd713d671f3ffe73b787825814335e0c7a33c63442b19c01f1b3720b90` |

最小の差分（r4 → r5）:
- `prep-policy.json`: `implementationAuthorizationBasis` だけ（上の placeholder と `stage2bAuditClosureCommit`）。Allowed 16、Denied 114（現行の104を同じ順で保持）、
  例外24は変更なし。
- `tools/prep/check.mjs`: basis の置き換え、`authorizationMatchesPolicy` の先頭に placeholder の拒否（2行）。
- `tools/prep/check.test.mjs`: `RV_BASIS`、basis が記録された承認であることの検査、refusal boundary の試験の SHA-256 固定、artifact の名前を r5 に、
  basis の負の試験の追加。
- `tools/b2-entry/test/authorization-migration.test.mjs`: live の basis の期待値。
- fixture: 変更なし（現行の 2A Policy と byte 一致）。

検証（isolated な一時 repository）: 別の repository への適用で5 file が byte 一致。そのままでは `check.mjs` exit 1。模擬の承認を入れると
check 95・check.test 136・ci・b2-entry 155。負の試験23種（placeholder の basis、`authorizedBy: kiro`、`approvalRecord` の削除、Allowed への
`real_candidate_execution`・`one_vm_smoke_execution`、denied からの Candidate / 参照 / Smoke / `CANDIDATE_RUN` / network / download / measured / sharing /
packaging / push / merge / `clock_high_water_override` の削除、Smoke への例外、code の例外への実行の追加）は全て exit 1、対照は exit 0。固定した試験の
file を1行変えると check.test が fail。rollback: `git revert` で tree が base と同一（`b05b5b31…`、2A の試験 130 pass）、`git apply -R` で差分 0。
作業 tree への `git apply --check` は OK（適用していない）。r1〜r4 は履歴。

作業 tree: typecheck exit 0、`npm test` exit 0（node:test 898、Vitest 371、generator 55）、check 95、ci 130 pass、b2-entry 155、b1 107 / 2 skipped、`git diff --check` exit 0。
