# Stage 2B WP6-2 run lease の監査追補: 終端状態と未完了の permit（HD-0004）

- 範囲: HD-0004 の承認範囲内。変更は `runtime-validation-lease.ts` と `stage2b-run-lease.test.ts` だけ。
- 前提の commit: 実装 `bc7106f`、報告 `5e05808`（`stage2b-wp6-2-run-lease-implementation.md`）。
- 修正の commit: 本追補の直前の commit（`git log -2 -- packages/runner-controller/src/runtime-validation-lease.ts` で確認）。
- 実行: NO-GO のまま。VM・Lima・guest・network・workload は NOT_RUN。production の lease は発行していない。Policy・pin 済みの test・entry・boundary は変更していない。push・merge・PR はしていない。

## 1. Finding

| ID | 重さ | 内容 |
| --- | --- | --- |
| F-1（独立レビュー） | P1 | S3 の permit を未完了のまま S11（RUN_CLOSED）が成功し、CLOSED の後に S3 を完了できた。CLOSED の lease の `completed` が変わり、S3 の receipt も発行された。 |
| F-2（F-1 の再現中に発見） | P1 | RUN_CLOSED の permit が未完了の間に、実行の段階（S7 VM_CREATED を含む）を要求できた。close の最中に cleanup の target が記録され、その VM を消さないまま CLOSED になった。 |

WP6-2 では permit をどの効果にも接続していない（R-L7）。このため実際の VM が残る危険はなかった。ただし、効果を接続する WP（WP6-3 以降）では、close の後の操作や VM の取り残しにつながる。

## 2. 再現（修正前、`bc7106f` の lease module）

repository の外の `/tmp/wp62f/repro.test.ts` で実行した。test の helper を写して import を絶対 path にしたもの。commit はしていない。

- Command: `node --test repro.test.ts`（cwd `/tmp/wp62f`、Node v26.8.1、macOS、Kiro Sandbox）
- 終了コード: 0（観測を出力するだけの script）

| 手順 | 修正前の結果 |
| --- | --- |
| F-1: S3 の permit を受けた後に RUN_CLOSED を要求 | `{"ok":true}` |
| F-1: S11 を完了 | `state: CLOSED`、`completed: ["RUN_CLOSED"]` |
| F-1: S3 を SUCCEEDED で完了 | `ok: true`、`state: CLOSED`、receipt あり、`completed: ["RUN_CLOSED","TRANSPORT_READY"]` |
| F-2: S3〜S6 の後に RUN_CLOSED を要求し、未完了のまま S7 を要求 | `{"ok":true}` |
| F-2: S11 を完了 | `state: CLOSED`、`cleanupTarget: "prc-0123456789abcdef"`（VM_DELETED なし） |
| F-2: S7 を完了 | `ok: true`、`completed` の末尾に `VM_CREATED` |

修正後に同じ script を実行すると、RUN_CLOSED は `permits_outstanding`、S7 は `lease_closing` で拒否された。

## 3. 原因

- lease は permit ごとに一回限りの印を持つが、lease の側には「発行済みで未完了の permit」の記録がなかった。
- RUN_CLOSED の要求は、VM の target があるときに VM_DELETED の receipt を求めるだけで、他の permit の完了を求めていなかった。
- RUN_CLOSED の permit が未完了の間、lease の state は EXECUTION か CLEANUP_ONLY のままなので、他の段階の要求を止める条件がなかった。
- `completeLeaseStep` は RECOVERY_REQUIRED だけを拒否し、CLOSED の後でも `completed` への追加と receipt の発行を行っていた。

## 4. 修正（`runtime-validation-lease.ts`、+14 / -1）

1. `LeaseRecord.pending: Set<object>`。発行して未完了の permit の集合。permit の発行時に加え、完了時に結果（SUCCEEDED / FAILED、拒否を含む）にかかわらず除く。
2. RUN_CLOSED の要求は、`pending` が空でないとき `permits_outstanding` で拒否する。既存の「順序の違反」と同じく `violation` として扱い、EXECUTION なら CLEANUP_ONLY に縮める（最初の revocation の理由は残る）。拒否の時点では receipt も RUN_CLOSED の一回限りの印も消費しない。未完了の permit を SUCCEEDED か FAILED で完了すれば、close を要求し直せる。
3. RUN_CLOSED を permit した後は、EVIDENCE_COLLECTED（と、一回限りの検査に落ちる RUN_CLOSED）以外の段階を `lease_closing` で拒否する（`violation`）。
4. `completeLeaseStep` は、CLOSED の後に EVIDENCE_COLLECTED 以外の permit を `lease_closed` で拒否する。state、`completed`、receipt はどれも変えない。2 と 3 によって、この状態に達する経路は残っていない（多重の防御）。

変えていないもの:

- export の集合と型、`LeaseView` の形
- import（四つのまま）
- 発行の検査 I1〜I8
- RECOVERY_REQUIRED の契約: 終端であり、lock の喪失で cleanup も許さない。
- CLEANUP_ONLY の契約: 実行の段階は `lease_execution_revoked`。CLEANUP_ONLY での遅い SUCCEEDED は、close の前なら `completed` に記録し、receipt も発行する。
- S10 / S11 の cleanup: 記録した VM だけを削除でき、削除の後に close できる。
- 正常な S3〜S12 の流れ

## 5. Test（`stage2b-run-lease.test.ts`、+84 / -0、3 件を追加）

| Test | 内容 | 結果 |
| --- | --- | --- |
| LT23（F-1） | S3 が未完了なら RUN_CLOSED は `permits_outstanding`。CLEANUP_ONLY に縮み、何も消費しない。S3 を FAILED で完了すると close できる。CLOSED の後の S3 の再完了は `permit_already_used`、`completed` は `["RUN_CLOSED"]` のまま。revoke 済みの lease では最初の理由が残り、遅い S3 の SUCCEEDED は close の前に記録される。 | PASS |
| LT24（F-2） | RUN_CLOSED の permit が未完了の間は、S7 と S10 が `lease_closing`（target は記録されない）、S11 の再要求は `step_already_requested`、S12 は `step_out_of_order`。S11 を完了すると CLOSED になり、S12 も完了できる。S7 が未完了のときは、記録した VM を S10 で削除できるが、S11 は S7 の完了まで `permits_outstanding`。 | PASS |
| LT25 | CLOSED の後の完了の guard が `completed` の変更より前にあり、`pending` からの削除がその前にあること（**静的**）。挙動: CLOSED の後でも S12 は完了でき、FAILED でも CLOSED のまま。RECOVERY_REQUIRED では未完了の permit があっても close も完了もできない。 | PASS |

既存の LT1〜LT22（17 件）は変更せずにすべて PASS。lease の test は 17 件から 20 件になった。

## 6. Mutation（FM1〜FM8）

変更したのは `runtime-validation-lease.ts` だけ。各 mutation の後に修正後の file を戻し、SHA-256（`621f7efc…ec409106`）の一致を確認した（8 件とも restored）。対象は `node --test packages/runner-controller/test/stage2b-run-lease.test.ts`。

| ID | Mutation | 失敗した test | 結果 |
| --- | --- | --- | --- |
| FM1 | `permits_outstanding` の拒否を外す | LT23、LT24 | 検出 |
| FM2 | `lease_closing` の拒否を外す | LT24 | 検出 |
| FM3 | CLOSED の後の完了の guard を外す | LT25 | 検出（**静的な検査だけ**） |
| FM4 | FM1 と FM3 を同時に入れる | LT23、LT24、LT25 | 検出 |
| FM5 | `pending` に加えない | LT23、LT24 | 検出 |
| FM6 | `pending` から除かない | LT6、LT12 / LT13、LT14、LT15、LT20、LT23、LT24、LT25 | 検出 |
| FM7 | `permits_outstanding` で lease を縮めない | LT23 | 検出 |
| FM8 | close の最中に S10 を許す | LT24 | 検出 |

FM3 は、修正 2 と 3 がある限り挙動では区別できない（等価な mutant）。この guard は、修正 2 か 3 が失われたときの防御として扱う。修正 2 を同時に外した FM4 は、挙動の test（LT23）で検出される。

元の LM1〜LM18 は今回は再実行していない（**NOT_RUN**）。修正は LM の対象の行を変えておらず、LM の対象の test（LT1〜LT22）は変更せずに PASS している。

## 7. 回帰と監査（修正後の作業 tree、commit 前に実行）

環境: macOS（darwin）、Node v26.8.1、Kiro Sandbox、cwd は repository の root。log は `/tmp/wp62f/post-*.log`（commit していない）。

| Command | 終了 | 結果 | 前回（`5e05808`） |
| --- | --- | --- | --- |
| `npm run typecheck` | 0 | error なし | 0 |
| `npm test` | 0 | 1020 / 371 / 55 pass、fail 0 | 1017 / 371 / 55 |
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95; product=NOT_RUN; IDE=NOT_RUN` | 95 |
| `node --test tools/prep/check.test.mjs` | 0 | 136 pass | 136 |
| `node --test tools/b2-entry/test/` | 0 | 155 pass | 155 |
| `npm run test:b1` | 0 | 107 pass、2 **skipped** | 107 pass、2 skipped |
| `git diff --check` | 0 | 問題なし | — |

- `npm test` の増分 +3 は LT23〜LT25。
- b1 の 2 件の skip は、Kiro Sandbox が socket を listen できないため。pass として数えていない。

| 監査 | 結果 |
| --- | --- |
| Boundary | `boundary.test.ts` は変更なし。R-L1〜R-L7 の test は PASS。R-L8（`WRITING_TESTS`）も変更なし。 |
| Policy | `prep-policy.json` の SHA-256 `24366323…701755`（不変） |
| Pinned Test | `stage2b-entry-admission.test.ts` `7183ddaf…a6a1c3`、`stage2b-refusal-boundary.test.ts` `0bb18d1a…97a7a88`（不変） |
| src の変更 | `runtime-validation-lease.ts` だけ。runner-controller の他の src の SHA-256 は修正前と一致 |
| Import Graph | lease の import は同じ四つ。lease を import する src は entry だけ。新しい import はないので、循環、index の閉包、lease の閉包は変わらない。 |
| index の export | 224。lease の名前を含まない |
| Production Flag | `CANDIDATE_OPERATIONS_ENABLED`、`REAL_EXECUTION_ENABLED`、`AGENT_EXECUTION_ENABLED`、`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED` などを含む file は変更していない。lease は production の lease を作らず、`PRODUCTION_LEASES` に書かない（LT4、R-L5）。 |

## 8. 残存リスク

- **未完了の permit が close を止める。** 保持者が完了しない permit があると、close できない。期限も強制的な close もない（HDR-21 の cleanup の猶予時間は未解決のまま）。呼び出し元は、その permit を FAILED で完了してから close するか、`markLeaseRecoveryRequired` で RECOVERY_REQUIRED にする必要がある。この扱いは効果を接続する WP で決める必要がある。
- **S7 の未完了中の S10。** VM の作成が未完了でも、記録した target の削除は許している（作成中の VM を cleanup できるようにするため）。削除と作成の競合の扱いは、効果の側（WP6-3 以降）で決める必要がある。WP6-2 では効果に接続していないので未実証。
- **CLOSED の後の guard の実証。** FM3 は静的にしか検出できない（§6）。
- **CLEANUP_ONLY での遅い SUCCEEDED。** close の前なら記録し、receipt も発行する（既存の契約）。その receipt で実行の段階は要求できない（`lease_execution_revoked`）。
- **状態は memory だけ。** runtime が終わると `pending` も失われる。recovery は durable な registry と ledger が担う（既存のまま）。
- **元の LM1〜LM18 は再実行していない（NOT_RUN）。**
- 既存の未解決の指摘は変わらない: N-P1-12（HDR-33。production の権限の出所は証明していない）、N-P1-13 / HDR-35、HDR-21、HDR-31 P0、N-P2-4、N-P2-5、N-P1-14B。

## 9. 推奨

| 対象 | 推奨 |
| --- | --- |
| F-1 / F-2 の修正 | 独立レビューの後に受け入れ |
| WP6-2 TEST-only run lease | 独立レビューの後に GO（§8 と既存の指摘を開いたまま） |
| production の lease、WP6-3 以降、実行 | NO-GO |
