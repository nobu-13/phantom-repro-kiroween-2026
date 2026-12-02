# WP-C C3＋C4 実装報告（HD-0030、コードのみ）

- Decision: HD-0030（`docs/design/core/stage2/decisions/HD-0030.md`）
- Scope: `REFERENCE_PROBE_C3C4_GUEST_PATH_AUTHORIZATION_V2_CODE_ONLY`
- Baseline: `7f39d22ed2c5b641b78db66afcdbfbcfc10e0f8d`（branch `review/stage2b-wp6-4b1`）
- Policy 移行 commit: `cd7b72522cc0282bf26cc5e3ec14fbd5e5870750`
- executionPermission = NOT_GRANTED、executionStatus = NOT_RUN、verdict = NONE。VM・Guest・Harness・Network・Lima は実行していない。

## 1. 変更

| 区分 | パス |
|---|---|
| 新規 src | `packages/runner-controller/src/reference-probe-request.ts`、`reference-probe-execution-binding.ts`、`reference-probe-integrity-observation.ts`、`reference-probe-authorization-v2.ts`、`reference-probe-guest.ts` |
| 変更 Guest（追加のみ） | `packages/runner-controller/guest-agent/main.ts`、`guest-agent/protocol.ts` |
| 新規 test | `test/reference-probe-request.test.ts`、`reference-probe-guest.test.ts`、`reference-probe-guest-acceptance.test.ts`、`reference-probe-authorization-v2.test.ts`、`reference-probe-c3c4-boundary.test.ts`、`reference-probe-c3c4-mutation.test.ts`、`test/support/reference-probe-c3c4-fixtures.ts` |
| 変更 test（WP-B、限定） | `test/reference-probe-boundary.test.ts`：新規 5 モジュールの許可と、新しい Guest tree digest の検証のみ |

C2 の Transfer Scope、SteppedGuestAgent、Backend、Transport、v1 の 3 モジュール、`index.ts`、`src/testing/`、既存の Golden 値は変更していない。

## 2. C3

- 固定 Request（`phantom-repro/guest-agent-reference-probe-request/v1`）：R1 Bundle 記録の全体を含む。Guest は Bundle の canonical digest を自分で再計算し、Request の値と Pin（R1 Bundle digest、Scenario の SHA-256 とサイズ、Invocation、H-02 の試行 Limits、cell / scenario / trial）を照合する。そのうえで Candidate の規則（`validateRequest`）も適用する。Host と Guest の一致はバイト単位で試験している。
- 操作別の受付：`RV_REQUESTS_ACCEPTED = false` と `REFERENCE_PROBE_REQUESTS_ACCEPTED = false` を追加した。`AGENT_EXECUTION_ENABLED` と `CANDIDATE_REQUESTS_ACCEPTED` は変更していない。各要求は、それぞれのフラグで経路に入る前に拒否される。3 つの parser は互いの形式を受け付けない。
- 追加のみであることを試験で確認：HD-0030 の追加部分を取り除くと、main.ts と protocol.ts はベースラインのバイト列に戻る。
- Host Stepped Guest（`reference-probe-guest.ts`）：Execution Binding の 19 Command を順に 1 回ずつ yield する。C2 Scope の期待値とは Command ごとに一致する。Staging Writer は注入型で、本番のファイル書込経路はない。bootstrap はファイルごとの SHA-256 を照合する。cleanup-unit は prepare-unit の送信後に 1 回だけ送る。FAILED_TO_RUN（未確認）のあとは何も送らない。別の VM、または trial index 0 以外の slot は Transfer なしで拒否する。発行は既存の TEST Issuer のみで、本番 Issuer はない。

## 3. C4

- Execution Binding（`phantom-repro/reference-probe-execution-binding/v1`）：Draft Identity（draftRunId = plan.runId、draftTrialId、resource、VM、draft plan digest）と Execution Identity（probeRunId ≠ draftRunId、`${probeRunId}-trial-0`、vmNameFor、stagingTrialId）、19 Command の Transfer Plan digest、Request digest、Bundle、Scenario、Guest Agent のファイルごとの digest、Runtime pin、eim-v2、v1 Binding digest を含む。v1 Binding は再計算して照合する。
- Integrity Observation：HEAD、eim-v2、Guest Agent の実バイトを読み取り専用で観測し、Runtime archive は渡されたバイトを hash する。発行済みの記録だけを受け付ける。
- Authorization v2（`phantom-repro/reference-probe-authorization/v2`）：Envelope はバイト列で受け取り、canonical JSON と改行 1 つ（64 KiB 以下）に限る。Schema は全階層で厳格に検査し、署名は canonical base64 の 64 バイトに限る。Anchor は操作専用、有効期間 7 日以内とし、失効リストを持つ。Clock は発行済みの host clock reading のみ受け付け、不確かさの区間全体で有効期間を判定する。有効期間は 24 時間以内。Nonce Ledger View を必須とし、nonce、authorization、probeRunId の再利用と high-water の巻き戻しを拒否する。署名対象の全項目を Runner 側の Binding と実バイトの観測に照合する。`TRUSTED_REFERENCE_PROBE_KEYS = []`。本番 verify は常に REFUSED。

## 4. Guest tree digest

| | tree digest | main.ts | protocol.ts |
|---|---|---|---|
| ベースライン `7f39d22` | `sha256:c95eeee369bc460c1734a2edc70ce5ab337324b463b56879aadedb75633ff028` | `d2ccb817…8896c8` | `438b2995…800cfc` |
| HD-0030 後 | `sha256:5ae12921fd0cc0e3845eab3eeb99526c3e042d3bd8d0c15ea07aa2a3f9b3c1bc` | `9f46ad09…16770b4` | `aeede7d8…ab6a28a1` |

launcher（`agent`）と 3 つの shell script のバイト列は変わっていない。

## 5. 検証（Kiro が実行、合成データ／Fake のみ）

- `npm run typecheck` exit 0。`npm test` exit 0（node:test 1330 pass / 0 fail、Vitest 438 pass（23 files）、candidate-generator 80 pass）。
- `node tools/prep/check.mjs` exit 0（checks=95）。`node --test tools/prep/check.test.mjs` 162 pass。`node tools/prep/ci.mjs` OK。`npm run test:b2-entry` 155 pass。`npm run test:b1` 107 pass / 2 skip。
- 新規テスト 43 件（request 7、guest 9、acceptance 5、authorization v2 12、boundary 6、mutation 4）。
- データ Mutation（テストファイル内）：Request の全 leaf、4 種の Operation Response の全項目、Trial Response の識別・整合項目、署名済み Envelope（2694 バイト）の 23 バイトおきの 1 バイト変更 118 箇所をすべて検出した。trialId は Guest 単体では検証できず、Guest の Request path 規則で拒否される。形式の正しい v1 Binding digest の差し替えは、Host の Request digest 照合で拒否される。
- ソースコード Mutation（開発時の確認、49 件、SHA-256 で復元を確認）：DETECTED 45。SURVIVED 4 件はいずれも冗長な防御で、次のとおり。
  - E6：Draft との identity 衝突検査。現在の命名規則では到達しない。
  - G1、G8：cleanup の二重送信防止。状態遷移が先に止めるため冗長で、両方を同時に外しても挙動は変わらない。
  - G10：run-trial 直後の faulted 判定。cleanupOnce 自身が同じ判定をするため等価。

## 6. NOT_RUN と Fake の区別

- Runtime archive：本物の pinned archive はリポジトリにないため、Pin との一致は NOT_RUN。テストの Guest 結果は `SYNTHETIC_TEST_PIN` であり、本番の照合関数は合成バイトを拒否する。Authorization v2 の正常系は、残る rule が `runtime_archive_not_observed` または `runtime_archive_pin_mismatch` の 1 件だけになることまでを示した。成功記録の発行経路は、本物の archive がなければ到達しない（NOT_RUN）。
- VM・Guest・Harness・Network・Lima・Trusted Clock の本番結線・Durable Nonce 消費：未実施（禁止）。

## 7. C5＋C6 への引継ぎ

- Gate は Permit の直前に v2 を再検証し、Integrity を再観測する。発行済みの v2 結果（`runtimeArchive = PIN_MATCHED_FROM_OBSERVED_BYTES`）だけを受け付ける。
- nonce、authorizationDigest、probeRunId、clock high-water を Durable に 1 回で消費する（RV の `beginRun` と同じ形）。
- Permit は authorizationDigest、executionBindingDigest、executionIdentity、transferPlanDigest に結び付ける。本番 Scope の発行時に transferPlanDigest を再計算して一致を確認する。本番の Stepped Guest はその Scope にだけ結び付けて発行する。
- 本番 Staging Writer（排他作成と後始末）、Trust Anchor の登録、Clock の結線、Guest 受付フラグの有効化は、それぞれ別の Human Decision で扱う。
- Controller の slot は、その contract の trial index 0（現在の Task A contract では R0 × 最初の scenario）で、Draft の cell / scenario とは一致しない。Guest は trial index 0 だけを検査し、slot を事実として記録する。probe 用の slot をどこから得るかは C5 で決める。
- `unit-init.sh` は 3 引数の Candidate 形の invocation を既に受け付ける（変更なし）。実際の動作は NOT_RUN。

## 8. 残留リスク

- Guest probe 経路の実際の動作（cgroup、netns、strace、unit-init）は未検証（NOT_RUN）。
- 試行 Limits は H-02 の値に固定した。異なる Limits を使うにはコード変更とレビューが必要になる。
- Runtime archive の Pin 一致と、v2 の成功記録の経路は、本物の archive が入手できるまで試験できない。
- ソース Mutation で SURVIVED となった 4 件は冗長な防御であり、単独では検出されない。
- HD-0029 の決定記録ファイルは docs にない（commit 文中のみ）。
