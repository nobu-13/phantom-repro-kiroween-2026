# 次の Human Gate 提案: Runner integration（PROPOSED・未適用）

状態: PROPOSED。`prep-policy.json`・`tools/prep/**` は変更していない。この文書は承認ではない。
作成: 2026-11-09、Stage 1（`CORE_GENERATOR_CODE_ONLY`）の完了後。出典: `../policy-migration-proposal.md` 段階3・4、
`.kiro/specs/02-isolated-runner-evidence/b2-real-smoke-1vm-plan.md`、`b2-limited-os-hs01-execution-proposal.md`、`docs/evidence/b1/README.md`。

## 0. 番号の不一致（人間の判断 H0）

依頼文では Runner integration を「Stage 2」と呼んでいる。`policy-migration-proposal.md` では段階2が Share / Receive（実行なし）、
段階3が Runner の1 VM 実行、段階4が Candidate の実行と Verifier 接続になっている。
この文書は Runner integration を次の gate として書く。Share / Receive を先にするか後にするかは人間が決める。

## 1. この gate で示したいこと

Stage 1 の Candidate を、隔離した VM の中だけで実行し、R0 / R1 / P0 / P1 の RunRecord を private ledger に記録する。
実行する Candidate は承認記録に manifest digest で固定する。現在の値は `sha256:c4b098eb…c67e8a` だが、manifest は generator の
code digest を含むので、`src/` を変えると変わる。承認の直前に再生成した値を使う。

- これで初めて runtime independence を測定の対象にできる（manifest にある file と pin した依存だけを VM へ渡し、host を mount しない）。
- Behavioral equivalence は、記録した RunRecord を Verifier が評価して初めて示せる。Measured Verification の有効化は、
  この gate に含めるか、次の gate に分けるかを人間が決める（H6）。

## 2. 人間の判断が必要な項目

| ID | 判断 |
|---|---|
| H0 | gate の順番（§0） |
| H1 | 参照（合成の利用側と candy-counter 1.0.0 / 1.1.0）を VM の中で実行してよいか。R0 / R1 には必要。現在 `reference_fixture_execution` は denied |
| H2 | 資源上限の既定値（tasks 2.3a: CPU、memory、時間、出力 size） |
| H3 | Human Authorization の信頼の起点と時計（現在、製品の実行 gate は常に REFUSED） |
| H4 | private data root の場所（repository の外、`.phantom-private/` 相当） |
| H5 | 実行者: Kiro の Sandbox は VM と network を遮断するため、B1 と同じく人間が Terminal で実行するか |
| H6 | Measured Verification（`measured_verification_enablement`）をこの gate に含めるか、次へ分けるか |
| H7 | trial 数と VM の扱い: 2 scenario × 4 cell × 3 trial、FRESH_VM_PER_TRIAL なら VM 起動 24 回 |
| H8 | guest 内の Node.js runtime の pin と取得手順（B2 Entry の pin を使うか。取得は人間） |

## 3. 必要な権限（正確な案）

新しい scope 案: phase `core-runner-integration-one-vm`、scope `CORE_RUNNER_INTEGRATION_ONE_VM_ONLY`。
現行の94件の denied は同じ順で残し、下の例外を付ける。Allowed は Stage 1 のものを引き継がない（Generator の code 変更は止まる）。

### Allowed（新規の案）

| 項目 | 内容 |
|---|---|
| `authorization_policy_migration`、`previous_policy_freezing` | 現行 Policy の凍結と移行 |
| `runner_admission_handoff_code` | Stage 1 の admission record と artifact を runner-controller の admission 入力へ渡す純粋関数 |
| `synthetic_dependency_materialization_from_fixture` | candy-counter 1.0.0 / 1.1.0 を参照 fixture から artifact digest で照合し、VM へ渡す tree に置く。registry・network なし |
| `one_vm_candidate_and_reference_run` | 承認した1 VM で R0 / R1 / P0 / P1 を実行する人間実行の harness |
| `private_ledger_runrecord_write` | private data root への RunRecord と生 log の書き込み |
| `sanitized_run_summary_documentation` | 秘密を含まない要約だけを `docs/evidence/` に置く |
| `runner_integration_unit_tests`、`runner_integration_fake_backend_tests` | 偽 backend・偽時計・一時 directory での試験 |
| `next_human_gate_proposal_documentation`、`kiro_development_evidence` | 文書 |

### denied item への例外（完全一致・paths 固定の案）

| denied | 例外の範囲 |
|---|---|
| `runner_controller_integration` | `packages/runner-controller/**` の admission 入力と process adapter の配線だけ |
| `child_process_spawn` | runner-controller の process adapter が、承認済みの `limactl` を固定 argv・shell なしで起動することだけ |
| `lima_invocation`、`real_lima_transport_execution`、`vm_lifecycle_execution` | Lima v2.2.1 vz、Ubuntu 26.04 arm64 の pin、専用 LIMA_HOME、承認した VM 台数と回数だけ |
| `guest_execution`、`node_runtime_execution` | guest の中で、pin した runtime だけ |
| `generated_candidate_execution` | guest の中だけ。ADMITTED で、manifest digest が承認記録と一致する Candidate だけ |
| `reference_fixture_execution` | guest の中だけ。H1 が承認された場合だけ |
| `dependency_materialization_pipeline` | 上の `synthetic_dependency_materialization_from_fixture` だけ |
| `runrecord_full_acquisition`、`production_private_ledger_write` | private data root だけ |
| `measured_evidence_generation_or_change` | private ledger と sanitized summary だけ |
| `real_execution_gate_enablement`、`one_vm_smoke_execution` | 人間が Terminal で実行する harness だけ。CI では実行しない |

### denied のまま（例外を付けない）

`network_access`（guest の network は default deny のまま）、`in_process_candidate_or_target_execution`（host で実行しない）、
`candidate_admission_as_execution_permission`（実行の許可は人間の Authorization 記録だけ）、
`generated_candidate_promotion_to_verified_or_shareable`、`generator_model_or_api_connectivity`、`automatic_phantom_generation`、
`real_os_verified_evidence_issuance`、`sharing`、`public_verification_summary_generation`、`git_push`、`pr_merge`、`aws`、
`dependency_addition`、`package_lock_change`、`apps_studio_change`、`packaging_or_distribution`、`ci_real_os_job_execution`、
`task_a_verifier_or_contract_change`、`measured_pass`。H6 で分ける場合は `measured_verification_enablement` も。

## 4. 完了条件の案

1. Stage 1 の試験と Policy の試験が全て pass（実行前）。
2. 実行は人間が Terminal で行い、正確なコマンド・終了コード・環境・対象範囲を記録する。
3. VM へ渡した tree が manifest の file と pin した依存だけであること（digest の一覧を ledger に残す）。
4. R0 / R1 / P0 / P1 の RunRecord が Task A `validateRunRecord` を通る。P1 は P0 に同じ ChangeSet を当てたもの。
5. 未実行は NOT_RUN、遮断は BLOCKED、欠測は PASS にしない。合成の観測と測定した Evidence を混ぜない。
6. VM の後始末（`cleaned` / `recovery_required`）を記録する。

## 5. この gate でも主張しないこと

- REAL_OS verified の発行、共有可、公開 summary。
- 合成の candy-counter 以外の対象。実在の package や実際の不具合の再現。
