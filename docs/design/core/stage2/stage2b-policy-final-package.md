# Stage 2B Policy final package（承認待ち、未適用）

根拠の決定: `STAGE2B-R5-DESIGN-20261110-01`（設計の承認だけ、`decisions/` に記録）。live Policy は Stage 2A
`CORE_RUNNER_INTEGRATION_CODE_ONLY` のまま（`prep-policy.json` SHA-256 `b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b`）。
code の commit `921f72e40b3d26035bbe28aa4e8c80eb87ca7e05`。何も実行していない。

## 1. artifact

| artifact | SHA-256 |
|---|---|
| `proposed-prep-policy.stage2b.r6.json`（適用後の `prep-policy.json`） | `026273b6ee1fccd0ef5fc72f08f3af31cbb709510154f1192324344f5c8558bf` |
| `runtime-validation-one-vm.r6.patch`（5 file、+718 / −100） | `f26ebc8229d97efa416bafcc6592313ba4730c77286e266c9b406aae03faf1e7` |
| 固定する試験 `stage2b-refusal-boundary.test.ts` | `0bb18d1aef90a59de20dcba1385dba945584a4d33f1629e66d5c0df5597a7a88` |
| 固定する試験 `stage2b-entry-admission.test.ts` | `7bc7042b951d64de519633afc10b76e0c48425b7c30e645abbc0fedc902ef68f` |

r5 → r6: Policy JSON は `implementationAuthorizationBasis.stage2bAuditClosureCommit` だけ（`9672e99…` → `921f72e…`）。Allowed 16・Denied 114・
例外24は byte で同一（検査済み）。`check.test.mjs` は固定する試験に entry admission を加え、artifact 名を r6 にした。

承認の placeholder: `authorizedBy: PENDING_HUMAN_APPROVAL_BY`、`date: PENDING_HUMAN_APPROVAL_DATE`、`approvalRecord: PENDING_HUMAN_APPROVAL_RECORD`。
`check.mjs` は placeholder を含む Policy を authorization として認めないので、r6 をそのまま適用しても有効にならない（exit 1）。

## 2. 24の例外と production の強制

「今の production」は Stage 2A のままの code の挙動。どの例外も、それだけでは実行を起こさない（実行の入口 `executeRuntimeValidation` は常に REFUSED）。

| # | 例外（denied → 許すもの） | Policy が許すこと | 今の production の挙動 | behavior の試験 |
|---|---|---|---|---|
| 1 | `runner_agent` → `guest_agent_runtime_validation_enablement` | Agent の有効化（guest-agent/** だけ） | `AGENT_EXECUTION_ENABLED = false`、全操作が `agent_execution_not_enabled` | candidate-guest-execution（静的）、refusal（Agent 無効の応答） |
| 2〜7 | `child_process_spawn`・`lima_invocation`・`real_lima_transport_execution`・`vm_lifecycle_execution`・`guest_execution`・`node_runtime_execution` → 人間の実行 | 人間が Terminal で VM 1台 | 本物の transport は作れない（`createRealLimaTransport` は throw）、`REAL_EXECUTION_ENABLED = false` | refusal-boundary（Smoke の拒否）、既存の execution-gate / process-transport の試験 |
| 8 | `production_private_ledger_write` → `private_data_root_configuration` | 3つの store module だけ、append-only | test root 以外は `production_private_ledger_write_not_authorized` | 既存の private-ledger-store / run-registry の試験 |
| 9 | `real_execution_gate_enablement` → `runtime_validation_gate_wiring` | `RUNTIME_VALIDATION_1VM` の gate の接続 | `evaluateExecutionGate` は REFUSED | 既存の execution-gate の試験 |
| 10〜12 | `b2_p2_and_later_execution_features`・`os_process_binding_execution`・`actual_process_signal_delivery` → 人間の実行 | 同上 | OS binding は登録されていない adapter を拒否 | 既存の os-process-binding の試験 |
| 13・14 | `approved_os_adapter_registration`・`production_capability_enablement` → gate の接続 | 同上 | production の capability は作られない | async-orchestrator（`productionExecutionCapabilities` の拒否） |
| 15 | `production_vm_config_write` → 人間の実行 | VM 設定を private root に | `PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED = false` | 既存の vm-config-writer の試験 |
| 16 | `trusted_wall_clock_enablement` → `host_clock_adapter_binding` | macOS host clock の接続（4 file） | `HOST_CLOCK_SOURCE_BOUND = false`、adapter の reading 以外は拒否 | stage2b-final-gate、clock-registry |
| 17 | `production_ownership_journal_write` → 人間の実行 | journal を private root に | test root 以外は拒否 | 既存の durable-ownership の試験 |
| 18 | `trusted_human_key_enablement` → `trusted_public_key_registration` | `TRUSTED_OPERATION_KEYS` に1鍵、`[RUNTIME_VALIDATION_1VM]` | 空。`authorizeRuntimeValidation` は `operation_keys_absent` | stage2b-readiness、refusal-boundary |
| 19 | `actual_signal_zero_probe` → 人間の実行 | 同上 | 実の signal は送らない | 既存の os-process-binding の試験 |
| 20 | `real_os_binding_execution_enablement` → gate の接続 | 同上 | 無効 | 既存の試験 |
| 21 | `runner_controller_integration` → 入口・workload・試験 | `RUNTIME_VALIDATION_1VM` の入口の code | 入口は `executeRuntimeValidation` で常に REFUSED、admission なしは `admission_absent` | entry-admission（固定） |
| 22 | `runner_integration_execution_constant_change` → gate の接続 | 実行の定数の変更 | 全て false（2A の check.test が行を検査） | 2A の check.test、refusal-boundary |
| 23 | `guest_agent_execution` → 人間の実行 | Agent の実行 | #1 と同じ | 同上 |
| 24 | `isolated_runtime_validation_execution` → 人間の実行 | Stage 2B の run | 入口が REFUSED | entry-admission（固定） |

例外があっても、Stage 2B が live の間ずっと次は code と固定した試験で拒否される: Candidate run（`executeCandidateRun`・`createCandidateGuestAgent`・
`verifyCandidateAuthorization('CANDIDATE_RUN')`）、B2 Smoke（`executeOneVmSmoke`・`executeOneVmSmokeAsync`、`TRUSTED_HUMAN_AUTHORIZATION_KEYS` の
file は例外の paths に無い）、grant の再利用、admission なしの入口。

code で強制できないもの: 「人間が macOS Terminal で実行し、Kiro は起動しない」（手順）。

## 3. nonce の durable な消費と VM の作成の前

`admitRuntimeValidation`（`src/runtime-validation-entry.ts`）が、将来の入口に入る唯一の admission:
1. `evaluateReadiness` が GO（16項目すべて VERIFIED、未知の項目なし）。
2. `checkPrivateRuntimeRoot` をこの関数の中で実行し、rule が無い（呼び出し側の結果は受け取らない）。
3. `claimRuntimeValidationGrant`: grant は `authorizeRuntimeValidationCore` が nonce と時刻の記録を fsync し、読み直した後にだけ存在し、1回だけ claim できる。

claim は最後なので、NO-GO や root の拒否では grant は使われない（nonce は消費済みのまま）。admission は発行した object だけが有効。production の入口
`executeRuntimeValidation` は admission があっても REFUSED（VM を作る code は無い）。試験（固定）: 順序、各段階の拒否、2回目の admission の拒否、
偽の grant / admission の拒否、admission の前に registry の file に nonce があること、production の admission が実の root の検査を使うこと。

Stage 2B の code の review の受け入れ条件: VM の作成（`createTrialVm` に至る経路）は `isAdmittedRuntimeValidation` が真の値からだけ到達できること、その試験。

## 4. 検証（isolated な一時 repository、`git archive HEAD`＋r6 patch）

| 試験 | 結果 |
|---|---|
| 別の repository へ適用 | 5 file が byte 一致、`prep-policy.json` は r6 artifact と byte 一致 |
| そのまま（placeholder あり） | `check.mjs` exit 1（`preparation_scope_changed`） |
| 模擬の承認値（`2099-01-01` / `HD-SIMULATED-FINALIZE-TEST`、承認ではない） | check 95、check.test 136 pass、ci OK、b2-entry 155 pass |
| 負の試験 136種（basis の placeholder・kiro・欠落・r5 basis、Allowed に Candidate / Smoke / network / download / sharing / push / packaging、Denied から21項目の削除、24の例外それぞれの paths の拡大・Candidate の追加・scope の拡大・削除、Smoke / Candidate / 参照 / network / CANDIDATE_RUN への新しい例外） | 136 / 136 が exit 1。対照は exit 0 |
| 固定した試験 file を1行変える | check.test が fail（2 file とも） |
| rollback: 有効化の commit の `git revert` | tree が base と同一、`prep-policy.json` は `b05b5b31…`、2A の試験 130 pass |
| rollback: `git apply -R` | 差分 0 |
| 作業 tree への `git apply --check` | OK（適用していない） |

作業 tree: typecheck exit 0、`npm test` exit 0（node:test 901、Vitest 371、generator 55）、check 95、ci 130 pass、b2-entry 155、b1 107 / 2 skipped、`git diff --check` exit 0。

## 5. 残る runtime の前提（全て未達）

Policy の承認の決定（日付と decision id）、Ed25519 の公開鍵、host clock の接続、registry の初期化と anchor、Node.js archive・image・Lima の確認、
private root と `/private/tmp/prv2b`、合成の workload、入口と gate の code とその review、Evidence の writer、`evaluateReadiness` が GO。現状は NO-GO。
NOT_PROVEN: Lima の shell / copy の実挙動、guest の tool、資源制限と network deny の効果、runtime の guest 互換性、host clock の正しさ。

## 6. 承認の時の手順（承認の決定が記録された後だけ）

人間が Policy 承認の決定（例: `HD-…` の id と日付）を記録した後、Kiro が placeholder 3つだけを置き換えた最終の patch と hash を出し、人間が
review する。その後の有効化と rollback の command は `stage2b-final-authorization-package.md` §9 と同じ（patch の名前と hash を最終版に替える）。

## 7. GitHub review の準備（push はしない）

- remote: `origin` = `https://github.com/nobu-13/phantom-repro.git`。branch `feat/task-b-b2-entry-closure`。手元の remote-tracking ref
  `origin/feat/task-b-b2-entry-closure` は `f52cad0`（fetch していないので最新とは限らない）。review の対象 commit は、この文書を含む commit。
- 送られるもの: commit とその祖先だけ。未追跡の `apps/studio/review-screenshots/`・`candy-bundle/`・`docs/evidence/b1/b1-isolation-summary.*` と、
  gitignore された `.phantom-private/`・`docs/worklog/current.md` は送られない。
- 確認（2026-11-10、手元の全 history）: `*.img`・`*.qcow2`・`*.iso`・`*.pem`・`*.key`・`*.p12`・`*.tar.gz`・`*.tgz`・`registry.jsonl`・`clock-head-*`・
  `.phantom-private`・`.prep-private`・`credentials/`・`secrets/`・`.env` に当たる file は無い。秘密鍵の PEM は無い。5 MB を超える blob は無い。
- 推奨（未変更、別の承認で）: `.gitignore` に `*.img`、`*.qcow2`、`*.tar.gz`、`*.tgz`、`registry.jsonl`、`clock-head-*` を足す。
- 人間が承認した場合の最小の command（新しい review 用の branch に、その commit までだけを送る）:
```sh
cd ~/Desktop/AWS/phantom-repro
git status --short                                   # 送るものは commit だけ。未追跡の file は送られない
git log --oneline origin/feat/task-b-b2-entry-closure..<review-commit>   # 送られる commit の一覧を確認
git push origin <review-commit>:refs/heads/review/stage2b-policy-r6
```
