# 次のPolicy提案（PROPOSED・未適用）

状態: PROPOSED。`prep-policy.json` と `tools/prep/check.mjs` は変更していない。適用には人間の明示承認と、
policy・checker・check.test の変更を一つの承認済みタスクとして別reviewすることが必要（01-boundaries）。
現行: phase `phantom-studio-client-ui-code-only`、scope `PHANTOM_STUDIO_CLIENT_UI_CODE_ONLY`。

方針: 一度に一つのscopeを承認する。下の段階は順番に、各段階の Evidence を review してから次へ進む。
どの段階でも `git_push`・`pr_merge`・`aws`・`network_access`（人間の取得手順を除く）・`trust_anchor_or_signing_key_generation`・
`installer_publication_or_release_upload` は denied のまま。

## 段階1: `CORE_GENERATOR_CODE_ONLY`（実行なし）

| 許可（案） | 内容 |
|---|---|
| `candidate_generator_contract_code` | 新規 `packages/candidate-generator/`: 入力検証、manifest、digest、独立性検査、admission判定。純粋関数＋一時dirへの書き込み |
| `candidate_generator_materialization_tempdir` | 試験の一時directoryへのsource tree書き込みだけ |
| `candidate_generator_tests` | node:test、合成入力だけ |
| `root_test_script_generator_inclusion` | root `test`・`typecheck` へ1 package追加（値を事前に固定） |

Allowed paths: `packages/candidate-generator/**`、`docs/design/core/**`、`docs/worklog/current.md`。
Denied paths: `packages/verifier-core/**`（Task A契約）、`packages/runner-controller/**`、`.github/**`、`prep-policy.json`、
`.phantom-private/**`、`candy-bundle/**`。
denied のまま: 生成物の実行、model接続（`automatic_phantom_generation`）、`dependency_addition`、`child_process_spawn`。
完了条件: candy-counter の手書きでない生成手順（決定的なtemplate変換）で Candidate を作り、Task A `validateCandidate` を通し、
原物fileの複製を `non_independent_candidate` で拒否する試験。生成成功を「対応確認」と表示しない。
未決（人間）: 生成の方式（決定的変換かmodelか）、candy-counter の「原物」をどこに置くか（公開fixtureのみ）。

## 段階2: `CORE_SHARE_RECEIVE_CODE_ONLY`（実行なし）

| 許可（案） | 内容 |
|---|---|
| `share_inventory_and_inspection_code` | file inventory、秘密文字列・sensitive path・size・symlink検査、ShareManifest作成 |
| `share_local_export_tempdir` | 試験の一時dirへのpackage書き出し（uploadなし） |
| `receive_validation_code` | schema・manifest・hash・path traversal・展開上限・symlink・未知形式の拒否 |
| `studio_share_review_integration` | Studio の Share Review に検査結果を表示（承認記録は人間の操作だけで作る） |

Allowed paths: `packages/share/**`、`apps/studio/**`（Share Review の配線のみ）、`docs/design/core/**`。
denied のまま: upload・GitHub投稿・公開summaryの発行・Re-run の実行。
Studio変更を含むため GUI E2E 再実行（人間）を完了条件に入れる。

## 段階3: `CORE_RUNNER_REAL_OS_ONE_VM`（Human Gate、実行あり）

既存の B2 提案（`.kiro/specs/02-isolated-runner-evidence/b2-limited-os-hs01-execution-proposal.md`、`b2-real-smoke-1vm-plan.md`）を
起点にし、新しい Runner を作らない。

| 許可（案） | 内容 |
|---|---|
| `lima_invocation`（限定） | 承認済みpinのlimactl、VM 1台、固定argv |
| `child_process_spawn`（限定） | runner-controller の process adapter だけ |
| `one_vm_smoke_execution` | 合成の決定的fixtureだけ（生成candidateではない） |
| `measured_evidence_generation_or_change`（限定） | private ledger と sanitized summary だけ |

必要な人間の判断: 資源上限の既定値（tasks 2.3a）、信頼の起点と時計（human-authorization が常にREFUSEDの理由）、
private data root の場所。Kiro の Sandbox は network を遮断するため、B1と同じく人間がTerminalで実行する。

## 段階4: `CORE_CANDIDATE_EXECUTION`（Human Gate）

段階1の Candidate を段階3の Runner で実行し、RunRecord → Verifier → Studio 表示まで接続する。
`runner_controller_integration`、`runrecord_full_acquisition`、`measured_verification_enablement`、`in_process_candidate_or_target_execution` 禁止の維持、
`task_a_verifier_or_contract_change`（必要な場合のみ別review）。ここで初めて R-01〜R-03・S-01〜S-05 の REAL_OS Evidence が作れる。

## 段階5: Re-run と packaging

受信packageの Re-run（段階2の検証＋段階3の admission＋人間の実行承認）、`studio_macos_packaging_local` の再確認。D-01 の対象。
