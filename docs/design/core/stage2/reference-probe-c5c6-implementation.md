# WP-C C5＋C6 実装記録（HD-0031・HD-0031-A1、コードのみ）

- Baseline: `e41f0f5c6f74e29a8a86bb1c3248b1f1347498e5`（branch `review/stage2b-wp6-4b1`）
- Scope: `REFERENCE_PROBE_C5C6_GATE_PERMIT_BOUNDARY_CODE_ONLY`、executionPermission NOT_GRANTED
- 実行したものはない。VM・Guest・Harness・Lima・Network・Push はすべて NOT_RUN。結果はすべて合成データと Fake の上の試験で、本番の成功を意味しない。

## 1. 変更した file

新規 src（6）: `reference-probe-admission.ts`、`reference-probe-gate.ts`、`reference-probe-permit.ts`、`reference-probe-orchestrator.ts`、`reference-probe-staging-writer.ts`、`testing/reference-probe-orchestrator-for-tests.ts`（`src/testing/` の新規はこの 1 つ）。

変更 src（4）: `async-process-transport.ts`（+63/-10）、`controller-core.ts`（+20/-6）、`stepped-guest-agent.ts`（+28/-5）、`transfer-scope.ts`（+69/-8）。

新規 test（8 files、54 tests）と support 1: admission 4、gate-permit 7、controller 4、orchestrator 8、staging-writer 10、production-refusal 7、c5c6-boundary 8、c5c6-mutation 6、`support/reference-probe-c5c6-fixtures.ts`。

承認済みの既存 test の限定変更（6）: `boundary.test.ts`（+20/-0）、`transfer-scope.test.ts`（+11/-4）、`reference-probe-boundary.test.ts`（+14/-2）、`reference-probe-c3c4-boundary.test.ts`（+23/-3）、`stage2b-authority-closure.test.ts`（+40/-1、HD-0031-A1）、`transfer-supervision.test.ts`（+73/-1、HD-0031-A1）。

Policy: `prep-policy.json`、`tools/prep/check.mjs`、`tools/prep/check.test.mjs`、`tools/b2-entry/test/authorization-migration.test.mjs`、凍結 fixture `tools/prep/fixtures/reference-probe-c3c4-guest-path-authorization-v2-code-only-prep-policy.json`（SHA-256 `d07d0183…b644`、HD-0030 の live Policy と byte 一致）。

記録: `decisions/HD-0031.md`（原文は未収録、§0 参照）、`decisions/HD-0029.md`（事後記録）、この文書。

## 2. 設計からの逸脱

| 設計 | 実装 | 理由 |
| --- | --- | --- |
| `controller.ts` に probe の入口を置く | 変更しない。`startProbeRunAsync` は `reference-probe-orchestrator.ts` | `stage2b-phase-b-driver.test.ts` の BK が package entry の export 数 236 を固定している（controller.ts は再 export される）。未承認 test のため |
| `transport-authority.ts` に `REAL_GATED_PROBE` を加える | 変更しない。`AsyncTransportAuthority` 型を `async-process-transport.ts` に置き、`authorityOf` は REAL_GATED_PROBE に undefined を返す | `stage2b-rv-transport.test.ts` の TG5 が型の文字列をそのまま固定している。未承認 test のため。既存の `backendTransportRule` は undefined を `transport_not_authorized` で拒否する |
| `transport-authority-view.ts`、`reference-probe-guest.ts` | 変更しない | guest を変えると `reference-probe-guest.test.ts`（未承認）が壊れる。slot 検査は guest ではなく probe backend に置いた |
| Policy の例外（設計 §5、9 候補） | 29be5c2 では 6 件。後の記録補完の commit で 8 件 | 29be5c2 の時点では §5 の原文が要約で失われていた。後で人間が §5 原文を添付し、照合で `controller_trial_slot_source_change` と `reference_probe_gate_or_permit_wiring` の不足が見つかったので、この 2 件を追加した。`reference_probe_trusted_clock_binding` は不要なので追加していない（HD-0031.md の照合表） |

## 3. Controller・Admission・Gate・Permit

- Trial slot: `REFERENCE_PROBE_TRIAL_SLOT = {trialIndex 0, scenarioId ctl-plain, cell R1, trialNumber 1}`（frozen）。`runProbeControllerAsync` は slot がちょうど 1 つで trialIndex 0 のときだけ動き、それ以外は ledger に何も書く前に `probe_trial_source_invalid` で投げる。既存の 48 trial の経路（`runAsync`）は無変更。Ledger には trialIndex 0 だけが残ることを試験した。
- Admission: 1 trial の見積り = preflight + materialization + trialBound + finalCleanup（合成 Policy で 895000 ms）を Runner Policy の `time.runBudgetMs`（`decideRunDeadline` と同じ値）と比べる。Plan の runBudgetMs（wall+grace）を予算にした Policy は `estimate_exceeds_run_budget` で拒否される。予算の境界 −60001〜+100000 ms で、admitted のとき Controller の BEFORE_TRIAL が START_TRIAL になることを試験した。48 trial の契約は既存 `decideAdmission` で検証し、別に記録する（ESTIMATE_EXCEEDS_RUN_BUDGET はその記録だけで無視）。
- Gate: registry を排他 lock し、run が無いこと、durable clock が初期化済みであること、issued な Admission が同じ Execution Binding のものであること、新しく発行した Integrity Observation、registry から作った nonce ledger view で Authorization v2 を検証する。PRODUCTION は `REFERENCE_PROBE_OPERATION_ENABLED`（false）と trust anchor（空）で常に拒否。TEST は `runtime_archive_pin_mismatch` 1 件だけを、archive の SHA が宣言した合成 pin と同じときに限り受け、`SYNTHETIC_TEST_PIN` と表示する。
- Permit: `issueReferenceProbeRunPermit` だけが `recordReferenceProbePermit` を呼ぶ（静的試験で回数を固定）。decision は 1 回だけ使える。registry にこの run がこの nonce で active であり、nonce が消費済みであることを確認してから、新しい observation と clock で再検証し、Authorization Digest・nonce・Execution Binding・Transfer Plan・identity・admission・観測 bytes が同じであることを要する。Permit は digest と run の objects に結び付き、scope・transport・guest がそれぞれ 1 回だけ結び付く。消費は 1 回だけ。
- Authorization Digest の再利用防止: digest = sha256(domain + canonical payload)、nonce は schema 上の必須署名項目、registry の `beginRun` が nonce を durable に消費する。gate は空の `consumedAuthorizationDigests` を渡す。「同じ digest は同じ nonce」を試験で示した（nonce なしの payload は schema で拒否、署名 bytes に nonce が入る、nonce を変えると digest が変わる、消費後は `nonce_replayed`・`probe_run_id_reused`）。Registry は無変更。

## 4. Transport・Scope・Guest・Staging

- Transport の 3 つの構築箇所（HD-0031-A1）: `fromExecutionDecision`（REAL_GATED、REAL_EXECUTION_ENABLED と issued decision と承認済み adapter、transfer は受けない）、`withTestAdapter`（REAL_WITH_TEST_ADAPTER、登録済み TEST adapter のみ）、`fromReferenceProbePermit`（REAL_GATED_PROBE のみ、`REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED`（false）、issued PRODUCTION permit で transport 未結合、承認済み adapter）。偽造・copy・Proxy・`Object.create` は authority を持たない。
- 相互使用の拒否: TEST scope は PRODUCTION の bind で `scope_origin_mismatch`。REAL_GATED_PROBE の規則は TEST scope を `production_scope_required` で拒否。TEST transport は TEST scope だけを bind する（`bindTransferScope(..., 'TEST')`）。本番 scope は本番 issuer が flag false で必ず拒否するため作れない。したがって「本番 scope → TEST transport」は、唯一の生成元が拒否することと、`bindTransferScope` が scope 自身の origin と transport の origin を比べること（mutation SC1 で検出）で示した。動的に本番 scope を作る試験はない。
- 本番 issuer: `issueProductionTransferScope`、`issueProductionSteppedGuest` は flag false の間すべて拒否（TEST permit、偽造、copy、Proxy を含む）。flag 以外の条件（PRODUCTION permit、identity、Transfer Plan Digest、未結合）は純粋な規則として個別に試験した。
- Staging writer: 専用 root（`<tmpdir>/phantom-rc-staging-root-*` のみ。`PRODUCTION_STAGING_WRITE_AUTHORIZED=false`）、0700 / 0600、所有者と mode の検査、path 上の symlink 拒否、`O_EXCL | O_NOFOLLOW`、file 128 MiB・合計 256 MiB、残骸の検出、lstat で link を辿らない削除と確認。試験は隔離した tmp だけ。
- Trial slot の事前検査の module: `src/reference-probe-orchestrator.ts` の `ProbeSlotGuardBackend`（probe backend）。VM 作成・unit 準備・target の前に、slot、resource id、probeRunId ≠ draftRunId、Permit の Execution Identity が Binding のものと同じことを確かめる。VM は最大 1 台。削除は常に通す。Guest file・Guest 試験は無変更。

## 5. Crash・Recovery

- `after_run_registration`、`after_permit`、`before_controller` の crash: VM なし、次の run は registry の audit で拒否、operator の recovery 後も同じ nonce・probeRunId は `nonce_replayed`・`probe_run_id_reused`。`before_controller` は staging の残骸も次の run を拒否する。
- `guard_target` の crash: VM 1 台。recovery が 1 回だけ削除し、2 回目の recovery は何も削除しない。2 台目の VM はない。
- staging の削除が確認できないとき（run directory が link に置き換わった場合）、run は閉じず（`staging_removal_unconfirmed`）、link 先は消さず、次の run は拒否される。
- Permit 後に registry lock を失うと Controller の前に `CONTEXT_CHANGED`（`registry_lock_lost`）で止まる。

## 6. Mutation と回帰

ソース mutation 75 件（定義と実行器 `/tmp/mut31.py`、SHA-256 `475f08f0…beef`。毎回 SHA-256 で復元を確認、`restored_sha_ok True`）。

| 結果 | 件数 | 内容 |
| --- | --- | --- |
| 動的試験で検出 | 65 | 初回で 34。初回の生存 6 件（G12、G14、O5、O6、O7、S10）は試験を追加して検出。G13 は置換文字列の誤りを直して検出 |
| timeout で検出 | 1 | O16（TEST capabilities の発行確認を外すと偽造 capabilities で run が終わらない） |
| 静的な固定でのみ検出 | 9 | G9、G11、A3、O3、O17、S2、S9、SG1、SG2。先行する検査が先に拒否する、または flag false で到達しない多重防御。`reference-probe-c5c6-boundary.test.ts` で行を固定した |
| 生存 | 0 | |

データ mutation（`reference-probe-c5c6-mutation.test.ts`）: permit binding の各項目、Execution Identity の各葉、scope 入力、run objects、slot の各項目、staging name の各 segment。

回帰（すべて exit 0）: `npm run -s typecheck`、`npm test`（node 1387/1387、Vitest 438/438、80/80）、`node tools/prep/check.mjs`（95 checks）、`node --test tools/prep/check.test.mjs`（167/167）、`node tools/prep/ci.mjs`、`npm run -s test:b2-entry`（155/155）、`npm run -s test:b1`（107 pass、2 skip）、`git diff --check`。runner-controller の package 単独 `node --test "test/**/*.test.ts"` は 996/996（npm test の node 1387 に含まれる）。

## 7. 変わっていないもの

Golden 値（`test/fixtures` 無変更）、guest tree digest（`5ae12921…`、`reference-probe-boundary.test.ts` で確認）、guest-agent の全 file、`controller.ts`・`transport-authority.ts`・`transport-authority-view.ts`・`reference-probe-guest.ts`・`index.ts`（byte を静的試験で固定）、`run-permit.ts`・`execution-gate.ts`・`human-authorization.ts`・`run-registry.ts`・v1 / v2 Authorization、verifier-core、`docs/evidence`、`.github`。実行 flag はすべて false。保護 path 4 つは commit に含めない。

## 8. 本番で NOT_RUN のもの

VM の作成・削除、Guest Agent の実行、Lima、Network、実 OS process、本番 registry・ledger・staging への書き込み、trust anchor による署名検証、Runtime Archive の本番 Pin との一致（実 archive なし）、trusted clock、承認済み OS adapter、本番 Permit の発行、Push。

## 9. WP-D に残るリスク

- 本番 Pin と一致する archive の検証経路（`PIN_MATCHED_FROM_OBSERVED_BYTES`）は、試験で一度も通っていない。
- 本番 scope・guest・transport は flag false で生成できないため、本番の組み合わせは純粋な規則と静的試験だけで確認している。
- trusted clock は未結合（本番 `readClock` は undefined）。P1-4 は未決定。
- O16 は assertion ではなく timeout で検出された（mutant の中で偽造 capabilities の run が終わらない）。実コードは偽造を `orchestrator_capabilities_not_issued` で拒否する（試験済み）。ただし、run が終わらない場合の外側の timeout は orchestrator に無い。
- `observed_bytes_changed_before_permit` などの多重防御 9 件は動的に到達できず、静的な固定だけで守っている。
- （解消）Policy の例外は記録補完の commit で設計 §5 と照合した（8 件、HD-0031.md）。
- （解消）HD-0031・HD-0031-A1 の原文は記録補完の commit で HD-0031.md §1 に収録した。
