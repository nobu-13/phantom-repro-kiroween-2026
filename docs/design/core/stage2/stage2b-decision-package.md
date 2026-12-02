# Stage 2B 判断材料（H-02 / H-03 / H-04 / H-05 / H-08）と Stage 2B Policy 案

状態: **提案。未承認。未適用。** live の `prep-policy.json` は Stage 2A（`CORE_RUNNER_INTEGRATION_CODE_ONLY`、SHA-256
`b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b`）のまま。Kiro は何も実行していない（Lima、VM、guest、
Agent、Candidate、参照のどれも NOT_RUN）。推奨は判断の材料で、承認ではない。

前提の commit: `da41bfb`（guest Agent の source、executor、strace observer）、`96839cd`（Agent の書き込み領域を tmpfs 1つに）。

Stage 2B の目的（README §6 B）: **Candidate でも参照でもない、決定的な合成の workload** を、VM 1台で、人間が Terminal で
動かし、Runner Agent・実行単位・network deny・資源の上限・stdout / stderr / trace の取得・後始末を確かめる。
Candidate / 参照の実行、`CANDIDATE_RUN`、24台の run、measured Evidence は Stage 2B に含めない。

## 1. 判断の一覧

| ID | 推奨 | Stage 2B に必要か | Policy の変更（案） |
|---|---|---|---|
| H-02 | Stage 2B 専用の値（§2）。製品の既定値にしない | 必要（認可 payload の `limits`） | 値は Policy に書かない。実行の例外の scope を `RUNTIME_VALIDATION_1VM` に限る |
| H-03 | 鍵: 人間が repository の外で Ed25519 を生成し、公開鍵だけを登録。時計: OS の wall clock を前提として記録し、認可の有効期間を 2 時間以内にする | 必要 | `trusted_human_key_enablement` → `trusted_public_key_registration`、`trusted_wall_clock_enablement` → `wall_clock_assumption_recording`（どちらも `human-authorization.ts` だけ） |
| H-04 | repository の外の専用 directory（0700、symlink なし、iCloud 同期の外）。`LIMA_HOME` は短い別 path | 必要 | `production_private_ledger_write` → `private_data_root_configuration` |
| H-05 | 人間が Terminal で実行。Kiro は runbook と sanitized summary だけ | 必要 | 新しい denied `kiro_initiated_execution`（例外なし） |
| H-08 | 承認済み pin（26.13.0 linux-arm64）の、人間が取得済みの archive。guest で SHA-256 を照合 | 必要 | `node_runtime_execution` → `human_terminal_runtime_validation_one_vm`。`node_runtime_download` は例外なし |

## 2. H-02 資源上限の既定値（tasks 2.3a）

- 元の問い: 「CPU・memory・pids・disk・stdout・stderr・wall の値をどう決めるか。」選択肢 (a) EC-03 の候補を採用する、
  (b) Stage 2B で測定してから決める、(c) 保守的な組み合わせを先に決める。
- 推奨: (b) の手順で、Stage 2B の1回の検証に使う値を (c) の形で今決める。製品の既定値にはしない。

| 項目 | Stage 2B の値 | 根拠 |
|---|---|---|
| `trialWallMs` | 5000 | `MEASURED_TRIAL_WALL_ENFORCEMENT_MAX_MS`（policy.ts）。EC-03 の wall の候補 5 s |
| `graceMs` | 1000 | EC-03 の grace の候補 1 s（範囲 [1, 2]） |
| `memoryMiB`（memory.max、swap 0） | 512 | EC-03 の hard max。layout T-B（tmpfs 1つ）で `512 ≥ 64 + 96`（resource-invariant.ts の working memory 96） |
| `diskMiB`（tmpfs 1つ） | 64 | EC-03 の safe default |
| `pids` | 128 | EC-03 の hard max |
| `stdoutBytes` / `stderrBytes` | 65536 / 65536 | EC-03 の範囲の下限。Controller の上限 1 MiB の内側 |
| trace（strace） | 1 MiB | `MAX_TRACE_BYTES`。超えたら `TRACE_TRUNCATED`（EXTRACTOR_FAILED） |
| CPU | 制限なし（`cpu.max` を書かない） | EC-03 の候補 100 %。超過は wall の TIMEOUT になる |
| VM | vz、2 vCPU、2 GiB、8 GiB | `renderInstanceConfig` の固定値（lima-command.ts） |
| `maxVms` / `maxTrials` | 1 / 1 | `RUNTIME_VALIDATION_1VM` の上限（candidate-run-authorization.ts） |
| `runBudgetMs` | 900000 | 起動を含む。`≥ maxTrials × (wall + grace)` を満たす |

- Security の理由: 上限の超過は `RESOURCE_LIMIT` / `TIMEOUT` として扱い、挙動の不一致にしない（既存の規則）。memory 128 /
  disk 64 の組は T-B で `128 < 160` となり不整合（EC-03 の初期候補が拒否される理由）。
- 現在の実装の前提: `checkTrialLimits`（wall ≤ 5000、memory > disk）、Agent は T-B（`96839cd`）、認可の `limits` の規則
  （maxVms は 1、maxTrials = maxVms）。Agent は `cpu.max` を書かない。
- Stage 2B で禁止のまま: この値を Candidate run（2C）や製品の既定値に流用すること。2C の値は 2B の結果を見て別に決める。
- Policy の変更: 値は Policy に書かず、人間が署名する認可の payload に書く。

## 3. H-03 信頼の起点と時計

- 元の問い: 「Human Authorization の Ed25519 公開鍵をどう登録するか。有効期間をどの時計で測るか。」選択肢（時計）
  (a) OS の wall clock を前提として受け入れる、(b) 人間が時刻を署名して渡す、(c) 有効期間を使わない（不可）。
- 推奨:
  - 鍵: 人間が自分の端末で、repository と開発 workspace の外で Ed25519 の鍵を生成する。公開鍵（SPKI base64）だけを、
    review した commit で `TRUSTED_HUMAN_AUTHORIZATION_KEYS` に加える。key id `hd-stage2b-runtime-validation-1`、
    鍵の有効期間（validFrom〜validUntil）は 7 日以内。この鍵は `RUNTIME_VALIDATION_1VM` だけに使う。
  - 時計: (a)。OS の wall clock を前提として記録し、1つの認可の有効期間（notAfter − notBefore）を 2 時間以内にする。
    nonce は1回だけ使い、使った nonce を private root の registry に記録する。
- Security の理由: 最も影響が大きい判断。鍵が漏れると任意の実行が認可される。短い有効期間と単一使用の nonce で、
  時計の巻き戻しや認可の再利用の影響を小さくする。
- 現在の実装の前提: `TRUSTED_HUMAN_AUTHORIZATION_KEYS` は空、`TRUSTED_WALL_CLOCK_AVAILABLE = false`。認可の有効期間の上限は
  コードでは 24 時間（`MAX_AUTHORIZATION_VALIDITY_MS`）。`TrustAnchor` に operation の制限の欄は無い。
- Stage 2B の実装で必要になる変更（2B の Policy の範囲）: 鍵の operation を `RUNTIME_VALIDATION_1VM` に結び付ける、
  2B の有効期間の上限を 2 時間にする、wall clock の前提を記録する。
- 禁止のまま: 秘密鍵を repository・workspace・Kiro に渡すこと。Kiro が鍵を生成すること（`trust_anchor_or_signing_key_generation`、
  例外なし）。`CANDIDATE_RUN` に使える鍵。
- Policy の変更: `trusted_human_key_enablement` と `trusted_wall_clock_enablement` に、`human-authorization.ts` だけを対象にした例外。

## 4. H-04 private data root

- 元の問い: 「ledger・Registry・生の stdout / stderr・staging の置き場。」選択肢 (a) repository の外の専用 directory、
  (b) repository の `.phantom-private/`、(c) `/private/tmp` の下。
- 推奨: (a)。
  - private root: 人間が選ぶ、repository の外の絶対 path。owner だけが読める（0700）。path のどこにも symlink が無いこと。
    この repository は `~/Desktop` の下にあるので、iCloud の「デスクトップと書類」同期の対象（`~/Desktop`、`~/Documents`）には置かない。
  - 中身: `ledger/`、`registry/`、`raw/`（生の stdout / stderr / trace）、`stage/`（copy-in の staging）、`configs/`（VM 設定）。
  - `LIMA_HOME`: socket path を 104 byte 未満にするため、短い別の path（B1 と同じ形、例 `/private/tmp/prv2b`、0700）。
  - 認可の payload の `privateDataRoot` に、その path を書く。
- Security の理由: 生の出力は秘密を含みうる。Kiro はこの directory を読まない。repository には sanitized summary
  （closed token、件数、digest）だけを `docs/evidence/` に置く（新しい denied `raw_private_output_in_repository`）。
- 現在の実装の前提: `PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false`、`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED = false`。
  private ledger / registry / ownership journal の code は O_EXCL・O_NOFOLLOW・owner-only を検査する。
- 禁止のまま: repository の中（`.phantom-private/` を含む）への新しい書き込み、Kiro による読み取り。
- Policy の変更: `production_private_ledger_write` → `private_data_root_configuration`。VM 設定と ownership journal の書き込みは
  人間の実行（`human_terminal_runtime_validation_one_vm`）の例外に含める。

## 5. H-05 実行者

- 元の問い: 「誰が実行するか。」選択肢 (a) 人間が Terminal で実行する、(b) Kiro が実行する。
- 推奨: (a)。Kiro は runbook を書き、sanitized summary を読むだけ。
- Security の理由: Kiro の Sandbox は VM と network を遮断する。実行の責任と鍵の操作を人間に残す。
- 現在の実装の前提: 実行の入口は全て REFUSED。executor の本番の factory は常に refused。
- 禁止のまま: Kiro が `limactl`・VM・guest を起動すること（新しい denied `kiro_initiated_execution`、例外なし）。
- Policy の変更: 実行の例外は全て「human in a Terminal」を scope に含む。

## 6. H-08 guest の Node.js runtime

- 元の問い: 「runtime の pin と取得。」選択肢 (a) 承認済み pin の、人間が取得済みの archive を使う、(b) 新しく取得する。
- 推奨: (a)。pin は 26.13.0 linux-arm64、SHA-256 `439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791`
  （runtime-pin.ts、`VERIFIED_OFFLINE`）。archive は B2 Entry で人間が取得したもの。guest で SHA-256 を照合してから
  `/opt/phantom/node` に展開する。archive が手元に無い場合は NOT_RUN とし、取得は別の判断にする。
- Security の理由: network を使わない。展開の前に digest を照合する。
- 現在の実装の前提: Agent は `/opt/phantom/node/bin/node` の上で動き、`v26.13.0`・linux・arm64 と realpath を照合する。
  runtime を guest に置く手順（provisioning）は Agent より前に要る（Agent 自身がその runtime で動くため）。この手順は
  未作成で、Stage 2B の実装の項目（固定の script、SHA-256 の照合、root の展開）。
- 禁止のまま: `node_runtime_download`（例外なし）。Candidate の runtime としての使用（2C）。
- Policy の変更: `node_runtime_execution` → `human_terminal_runtime_validation_one_vm`。

## 7. 判断に関わる確認事項

- strace の有無: 受理済みの B2 Entry Evidence（`docs/evidence/b2-entry/b2-entry-summary.md`、runId
  `b2e-20261105T025842Z-84267`、固定の image `ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img`）で EC-02 の availability は
  `AVAILABLE`。guest script は `command -v strace` で調べ、harness の試験は package の導入（`apt-get` など）が無いことを検査する
  ので、image に最初から入っていたと読める。**binary の path と版は記録が無く NOT_PROVEN**。Agent は `/usr/bin/strace` を
  前提にし、無ければ `available: false`（engagement は NOT_RUN、成功にならない）。この batch では再確認していない。
- `limactl shell`: Lima v2.2.1 の公開 source（`cmd/limactl/shell.go`）では、引数を1つずつ `shellescape.Quote` で quote し、
  先頭の `NAME=value` 形の引数を環境変数の代入として扱い、全体をもう一度 quote して guest の login shell の `-c` に渡す。
  guest の shell が文字列を解釈する。Kiro の argv は全ての要素が shell の意味を持たない文字だけで、先頭は `sudo`
  なので、quote しても変わらない（静的な model の試験）。**実際の挙動は NOT_PROVEN**（Stage 2B で確かめる項目）。
- `limactl copy` は既定で rsync か scp を使う。guest 側の `/phantom/stage/<trial>/files/` が無い場合の挙動は NOT_PROVEN。
  Stage 2B の実装で、staging の directory を先に作る手順か `copy -r` を決める。

## 8. Stage 2B Policy 案 `CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM`

| 項目 | 値 |
|---|---|
| phase | `core-runner-runtime-validation-one-vm` |
| basis | `{stage2aFinalClosureCommit: 96839cd64cffbb6a19fcdbdf0ab09e812e8a3bc8, authorizedBy: human, date: 2026-11-09}`。承認の時に、この文書を含む commit へ移してよい（H-16 と同じ扱い。その場合は patch を作り直す） |
| Allowed（16） | `authorization_policy_migration`、`previous_policy_freezing`、`runtime_validation_entry_code`、`runtime_validation_workload_authoring`、`runtime_validation_gate_wiring`、`guest_agent_runtime_validation_enablement`、`trusted_public_key_registration`、`wall_clock_assumption_recording`、`private_data_root_configuration`、`runtime_validation_unit_tests`、`test_tempdir_ledger_io`、`human_terminal_runtime_validation_one_vm`、`sanitized_runtime_validation_evidence`、`runtime_validation_documentation`、`next_human_gate_proposal_documentation`、`kiro_development_evidence` |
| Denied（112） | 現行の104件を同じ順で残し、8件を追加: `candidate_or_reference_execution_in_runtime_validation`、`runtime_validation_more_than_one_vm`、`kiro_initiated_execution`、`guest_image_or_tool_installation`、`guest_network_enablement`、`raw_private_output_in_repository`、`runtime_validation_authorization_reuse`、`candidate_run_operation_enablement` |
| 例外（24、denied の順） | 下表 |

| 例外を付ける denied | 許すもの | paths |
|---|---|---|
| `runner_agent` | `guest_agent_runtime_validation_enablement` | `packages/runner-controller/guest-agent/**` |
| `child_process_spawn`、`lima_invocation`、`real_lima_transport_execution`、`vm_lifecycle_execution`、`guest_execution`、`node_runtime_execution`、`b2_p2_and_later_execution_features`、`os_process_binding_execution`、`actual_process_signal_delivery`、`production_vm_config_write`、`production_ownership_journal_write`、`actual_signal_zero_probe`、`guest_agent_execution`、`isolated_runtime_validation_execution`（14） | `human_terminal_runtime_validation_one_vm` | `packages/runner-controller/**` |
| `real_execution_gate_enablement`、`approved_os_adapter_registration`、`production_capability_enablement`、`real_os_binding_execution_enablement`、`runner_integration_execution_constant_change`（5） | `runtime_validation_gate_wiring` | `packages/runner-controller/**` |
| `production_private_ledger_write` | `private_data_root_configuration` | `packages/runner-controller/**` |
| `trusted_wall_clock_enablement` | `wall_clock_assumption_recording` | `packages/runner-controller/src/human-authorization.ts` |
| `trusted_human_key_enablement` | `trusted_public_key_registration` | `packages/runner-controller/src/human-authorization.ts` |
| `runner_controller_integration` | `runtime_validation_entry_code`、`runtime_validation_workload_authoring`、`runtime_validation_unit_tests`、`test_tempdir_ledger_io` | `packages/runner-controller/**` |

人間の実行の例外の scope（全14件で同じ文）: `RUNTIME_VALIDATION_1VM` の operation だけ。人間が Terminal で、署名した単一使用の
Human Authorization で起動する。承認済み image の fresh な Lima 2.2.1 vz の VM 1台、人間が取得済みの archive の pin した
Node.js（guest で SHA-256 を照合）、guest Runner Agent、この目的のために書いた決定的な合成の workload 1つ。生成された
Candidate、参照アプリ、2台以上の VM、unit の中の network、Kiro による起動は、どれも含まない。

例外を付けない（denied のまま）: `generated_candidate_execution`、`generated_candidate_import_or_evaluation`、
`reference_fixture_execution`、`real_candidate_execution`、`in_process_candidate_or_target_execution`、
`full_runner_execution_engine`、`network_access`、`node_runtime_download`、`one_vm_smoke_execution`、
`candidate_run_authorization_enablement`、`registry_dependency_materialization`、`dependency_materialization_pipeline`、
`measured_*`、`real_os_verified_evidence_*`、`trust_anchor_or_signing_key_generation`、`candidate_generator`、
`task_a_verifier_or_contract_change`、`sharing`、`git_push`、`pr_merge`、`dependency_addition`、`package_lock_change`、
`apps_studio_change`、`ci_workflow_change`、追加の8件。

Policy が許しても、実行には毎回、人間が署名した `RUNTIME_VALIDATION_1VM` の認可が要る。Policy は手順上の状態であり、
OS のアクセス制御ではない。

### 8.1 artifact

| file | SHA-256 |
|---|---|
| `proposed-prep-policy.stage2b.json`（適用後の `prep-policy.json`） | `b734eb6dad0ef313cfc8de9c7cd4bbb716112759c13ac6fb6a55667104ec9099` |
| `runtime-validation-one-vm.patch`（5 file） | `700c2fef0fafdee3d1e8317a97a3f67dd4871ec4b6af4d8c87e6fa1a00d52c99` |

patch の内容:
- `prep-policy.json`: 上の値。
- `tools/prep/check.mjs`: `RUNTIME_VALIDATION_ONE_VM_AUTHORIZATION` を追加して live の phase を置き換え、
  `RUNNER_INTEGRATION_CODE_ONLY_AUTHORIZATION` を `RETIRED_AUTHORIZATIONS_BY_PHASE` に移す。照合の関数と検査項目数（95）は変えない。
- `tools/prep/fixtures/core-runner-integration-code-only-prep-policy.json`: 現行の `prep-policy.json` と byte 一致（SHA-256 `b05b5b31…`）。
- `tools/prep/check.test.mjs`: Stage 2A の試験を凍結した fixture に向け直し、Stage 2B の試験を6件追加（構造、Candidate run が
  code で拒否されたままであること、提案 artifact との byte 一致、完全一致以外の拒否、2A の凍結、2A の再有効化の拒否）。
- `tools/b2-entry/test/authorization-migration.test.mjs`: live の期待値だけ。

### 8.2 検証（一時 repository、`git archive HEAD`（`96839cd`）＋ patch、2026-11-09、Node v26.8.1）

| コマンド | 終了コード | 結果 |
|---|---|---|
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95` |
| `node --test tools/prep/check.test.mjs` | 0 | 136 pass / 0 fail、38.4 s |
| `node tools/prep/ci.mjs` | 0 | `PREP_CI_ENTRY_OK` |
| `node --test tools/b2-entry/test/` | 0 | 155 pass |
| 提案 artifact との byte 一致の試験 | 0 | pass。artifact を `{}` に替えると fail |
| 別の一時 repository へ `git apply` | 0 | 5 file が検証したものと byte 一致。`prep-policy.json` は artifact と byte 一致 |
| 作業 tree へ `git apply --check` | 0 | OK（適用はしていない） |

負の試験（一時 repository、1つずつ置いて `check.mjs`）:

| 置いた違反 | 結果 |
|---|---|
| Allowed に `real_candidate_execution` を追加 | exit 1 |
| 例外の paths を `**` に | exit 1 |
| `generated_candidate_execution` に例外を追加 | exit 1 |
| denied から `reference_fixture_execution` を削除 | exit 1 |
| 凍結した Stage 2A の Policy を live に戻す | exit 1 |
| 対照: 違反なし | exit 0 |

一時 repository は検証の後に削除した。

## 9. Stage 2B の実装で決めること（Policy の承認の後、code の前）

- 合成の runtime-validation workload の中身（固定の出力、資源の上限に触れる負の workload を含めるか）。
- runtime の provisioning（§6）と、guest の staging directory の作り方（§7）。
- 鍵を operation に結び付ける方法と、2B の有効期間 2 時間の実装（§3）。
- `RUNTIME_VALIDATION_1VM` の入口: 既存の B2 の固定の順序（CONTEXT → AUTHORIZATION → REGISTRY → GATE → …）を使い、
  `CANDIDATE_RUN` と `B2_SMOKE_1VM` は拒否のまま。
