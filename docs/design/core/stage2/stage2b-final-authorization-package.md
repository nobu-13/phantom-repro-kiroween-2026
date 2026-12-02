# Stage 2B Final Authorization Package（Human Gate 用）

状態: live Policy は Stage 2A `CORE_RUNNER_INTEGRATION_CODE_ONLY` のまま（`prep-policy.json` SHA-256
`b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b`）。開始 HEAD `98dc43d`、code の commit
`6279301e4443e2d0cf782737166a8dd468d7eb9a`。Lima・VM・guest・Agent・runtime・Candidate・参照は何も実行していない。network も使っていない。

Human Decision: host / operator の信頼の前提は受け入れる。run 間の時計の後退を検出しないことは受け入れない → durable な high-water mark を実装した。

## 1. 最終の Policy 差分（r4、未適用）

| artifact | SHA-256 |
|---|---|
| `proposed-prep-policy.stage2b.r4.json`（適用後の `prep-policy.json`） | `3ab24c38dffcb9b40d20001923aa89a4385c6602f608e5f88e65fe738266132f` |
| `runtime-validation-one-vm.r4.patch`（5 file、+700 / −98） | `fde6e68d0903f2194b9a9176722dbb8ff34933460e0a8d642c7a91a03c675686` |
| 凍結する Stage 2A Policy（patch が作る fixture、現行と byte 一致） | `b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b` |

patch の5 file: `prep-policy.json`、`tools/prep/check.mjs`（2B の authorization を追加、2A を retired に）、
`tools/prep/check.test.mjs`（2A の試験を凍結した fixture に向け、2B の試験6件）、
`tools/prep/fixtures/core-runner-integration-code-only-prep-policy.json`（新規）、`tools/b2-entry/test/authorization-migration.test.mjs`（live の期待値）。

basis: `{stage2bClockRegistryCommit: 6279301e4443e2d0cf782737166a8dd468d7eb9a, authorizedBy: human, date: 2026-11-09}`。patch を含む commit は自分を
指せないので、検証した最新の準備 commit（code の最終 commit）を使う（H-16 と同じ慣例）。r1〜r3 は履歴で、適用しない。

r3 からの変更: basis、private data root の例外の paths を3つの store module（`private-ledger-store.ts`・`run-registry.ts`・`ownership-journal.ts`）に
絞り、scope に「durable clock の記録、append-only、Runner は消さない・書き換えない」を明記、denied に `clock_high_water_override`（例外なし）を追加。

## 2. Allowed / Denied / 例外の変更（Stage 2A → r4）

- phase `core-runner-integration-code-only` → `core-runner-runtime-validation-one-vm`、scope → `CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM`。
- Allowed（20 → 16）
  - 残す 5: `authorization_policy_migration`、`previous_policy_freezing`、`test_tempdir_ledger_io`、`next_human_gate_proposal_documentation`、`kiro_development_evidence`
  - 外す 15: 2A の code 項目（handoff、bundle、Lima argv、Agent / observer の source、extractor、RunRecord、認可 schema、generator の整合、参照 fixture、2A の試験と文書）
  - 加える 11: `runtime_validation_entry_code`、`runtime_validation_workload_authoring`、`runtime_validation_gate_wiring`、`guest_agent_runtime_validation_enablement`、
    `trusted_public_key_registration`、`host_clock_adapter_binding`、`private_data_root_configuration`、`runtime_validation_unit_tests`、
    `human_terminal_runtime_validation_one_vm`、`sanitized_runtime_validation_evidence`、`runtime_validation_documentation`
- Denied（104 → 114）: 現行の104件を同じ順で全て残す。加える10: `candidate_or_reference_execution_in_runtime_validation`、`runtime_validation_more_than_one_vm`、
  `kiro_initiated_execution`、`guest_image_or_tool_installation`、`guest_network_enablement`、`raw_private_output_in_repository`、`runtime_validation_authorization_reuse`、
  `candidate_run_operation_enablement`、`stage2b_limit_change`、`clock_high_water_override`。
- 例外（7 → 24）: 2A の7件は全てなくなる（generator・observer・extractor などの code の変更は 2B では不可）。2B の24件:

| 許すもの | 対象の denied | paths |
|---|---|---|
| `human_terminal_runtime_validation_one_vm`（人間が Terminal で、VM 1台、合成の workload だけ） | `child_process_spawn`、`lima_invocation`、`real_lima_transport_execution`、`vm_lifecycle_execution`、`guest_execution`、`node_runtime_execution`、`b2_p2_and_later_execution_features`、`os_process_binding_execution`、`actual_process_signal_delivery`、`production_vm_config_write`、`production_ownership_journal_write`、`actual_signal_zero_probe`、`guest_agent_execution`、`isolated_runtime_validation_execution`（14） | `packages/runner-controller/**` |
| `runtime_validation_gate_wiring`（`RUNTIME_VALIDATION_1VM` だけ、`CANDIDATE_RUN` と B2 Smoke は拒否のまま） | `real_execution_gate_enablement`、`approved_os_adapter_registration`、`production_capability_enablement`、`real_os_binding_execution_enablement`、`runner_integration_execution_constant_change`（5） | `packages/runner-controller/**` |
| `guest_agent_runtime_validation_enablement` | `runner_agent` | `packages/runner-controller/guest-agent/**` |
| `private_data_root_configuration`（ledger、registry と clock の記録、ownership journal。append-only） | `production_private_ledger_write` | 3つの store module |
| `host_clock_adapter_binding`（macOS host clock、局所の信頼の前提、attestation は主張しない、1000 ms） | `trusted_wall_clock_enablement` | `host-clock.ts`、`host-clock-source.ts`、`runtime-validation-authorization.ts`、`test/boundary.test.ts` |
| `trusted_public_key_registration`（`TRUSTED_OPERATION_KEYS`、`[RUNTIME_VALIDATION_1VM]` だけ） | `trusted_human_key_enablement` | `runtime-validation-authorization.ts` |
| `runtime_validation_entry_code`、`runtime_validation_workload_authoring`、`runtime_validation_unit_tests`、`test_tempdir_ledger_io` | `runner_controller_integration` | `packages/runner-controller/**` |

例外なしで denied のまま: Candidate・参照の実行（`generated_candidate_execution`、`reference_fixture_execution`、`real_candidate_execution` など）、`CANDIDATE_RUN`、
`network_access`、`node_runtime_download`、Measured / REAL_OS Evidence、`sharing`、`apps_studio_change`、`packaging_or_distribution`、`git_push`、`pr_merge`、
`trust_anchor_or_signing_key_generation`、`task_a_verifier_or_contract_change`、追加の10件。

## 3. 時計の永続化の設計

private run registry（`run-registry.ts`、既存の append-only・SHA-256 chain・排他 lock・fsync・torn tail の修復）に記録を足した:
- `CLOCK_INITIALIZED {instance, source, wallEpochMs, uncertaintyMs}`: 明示的な初回の手順（`initializeClock`）。1回だけ。その digest が
  registry の anchor で、`RUNTIME_VALIDATION_1VM` の payload が `registryAnchor` として署名する。
- `CLOCK_ADVANCED {wallEpochMs, uncertaintyMs}`（`observeClock`）と `RUN_REGISTERED_AT {runId, nonce, wallEpochMs, uncertaintyMs}`（`beginRun` に reading を渡す）。
  後者は nonce の消費と時計の記録を1行で行う（両方か、どちらもないか）。
- 記録する時刻は減らない。high-water mark より 1000 ms 以内の後ろの観測は mark そのものを記録し、それより後ろは
  `clock_rollback_detected` で何も書かない。replay でも減少（`registry_clock_regressed`）と再初期化（`registry_clock_reinitialized`）を拒否。
- head file `clock-head-<seq>`（O_EXCL、0600、fsync）が最後の clock 記録の seq・digest と anchor を持つ。open で検査:
  registry が head より短い（古い copy への書き戻し、切り詰め）→ `clock_registry_truncated`、anchor が違う（別の registry に置き換え）→
  `clock_registry_replaced`、head が無い・壊れている・所有や mode が違う → `clock_head_missing` / `clock_head_corrupt`、初期化の後に registry が無い →
  `clock_registry_state_missing`。append と head の書き込みの間の crash は、lock の下で head を1記録だけ前に進めて直す。2記録以上の遅れは拒否。
- 同時の session は既存の lock（O_EXCL）で排除。追記の前に必ず disk から読み直して判定する（古い状態での書き込みなし）。
- 認可: 初期化されていない registry、mark より後ろの reading、anchor の違う registry は拒否。消費の後に、nonce と mark の両方が記録されたことを読み直して確かめる。
- process の中の経過時間は monotonic clock だけ（`HostClockAdapter.elapsedMs`）。

host / operator の信頼の前提のもとで証明できないこと: operator の file 権限を持つ者が registry と head を一緒に作り直すこと（鍵の無い chain は誰でも
計算できる）、初期化の時点で既に間違っていた時計、1記録だけ先の時刻を足す偽造（mark を進めるだけで後退はさせない）。これは NOT_PROVEN として扱う。

## 4. 試験と結果

追加した試験: `stage2b-clock-registry.test.ts`（8件。初回の初期化、順の観測、後退、jump、壊れた / 切り詰めた / 置き換えた registry、
初期化後の状態の欠落、head の欠落・破損・mode、偽造の記録、中断した追記、head の遅れと二重の head、同時の session と古い書き戻し、
restart 後の replay、別の registry の anchor、nonce と clock の1行の記録）。WP4 の試験に durable clock の負の試験6件を追加。

作業 tree（2026-11-09、Node v26.8.1）:

| コマンド | 結果 |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test` | exit 0、node:test 895 pass、Vitest 371 pass、generator 55 pass |
| `node tools/prep/check.mjs` | 95 checks OK |
| `node tools/prep/ci.mjs` | exit 0、130 pass、15.8 s |
| `node --test tools/b2-entry/test/` | 155 pass |
| `npm run test:b1` | 107 pass、2 skipped |
| `git diff --check` | exit 0 |

一度だけ、ci が 95.9 s かかって `PREP_CI_FAILED`、b2-entry が1件 fail した run があった。同じ code で再実行すると両方通り、再現しない
（機械の負荷によるとみられるが原因は未確認）。

r4（isolated な一時 repository、`git archive HEAD`＋patch）: check 95、check.test 136 pass、ci OK、b2-entry 155。artifact との byte 一致は pass、`{}` で fail。
別の repository へ適用して5 file が byte 一致、そこで check 95・check.test 136。rollback: `git apply -R` で差分 0、有効化の commit の `git revert` で tree が
base と同一、`prep-policy.json` は `b05b5b31…`、Stage 2A の試験 130 pass。作業 tree への `git apply --check` は OK（適用していない）。

負の試験（1つずつ、全て exit 1、対照は exit 0）: Allowed に `real_candidate_execution`・`clock_registry_reinitialization`。denied から
`generated_candidate_execution`・`reference_fixture_execution`・`candidate_run_authorization_enablement`・`network_access`・`node_runtime_download`・
`measured_evidence_issuance`・`sharing`・`apps_studio_change`・`packaging_or_distribution`・`git_push`・`pr_merge`・`stage2b_limit_change`・
`kiro_initiated_execution`・`clock_high_water_override` を削除。例外の paths を `**`。private root の書き込み paths を `packages/runner-controller/**` に。
registry の書き換えを許す。`clock_high_water_override` と `generated_candidate_execution` に例外。時計の許容を 5000 ms に。時計の例外に実行を足す。
basis を `d2f823d` に。r3 を live に。凍結した 2A を live に。（25種）

## 5. 残る NOT_PROVEN

Lima の `shell` / `copy` の実挙動と login shell の profile の影響、guest の `install`・`sha256sum`・`setpriv`・`nft`・`strace` の有無と版、cgroup v2 の
CPU・memory・pids・oom.group と tmpfs の計上の効果、network deny の効果、runtime の guest 互換性、archive の PGP 署名、host clock の正しさ、
§3 の operator による registry と head の一括の作り直し。

## 6. artifact の前提の確認（人間、読み取りだけ）
```sh
shasum -a 256 /path/to/node-v26.13.0-linux-arm64.tar.gz      # 439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791
grep ' node-v26.13.0-linux-arm64.tar.gz$' /path/to/SHASUMS256.txt
tar -tzf /path/to/node-v26.13.0-linux-arm64.tar.gz | grep -v '^node-v26.13.0-linux-arm64/' | head -1        # 出力なし
tar -xzOf /path/to/node-v26.13.0-linux-arm64.tar.gz node-v26.13.0-linux-arm64/bin/node | head -c 20 | xxd   # 7f45 4c46 0201 01 …、offset 0x12 b7 00
shasum -a 256 /path/to/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img   # 63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7
shasum -a 256 /path/to/lima-2.2.1-Darwin-arm64.tar.gz                      # 9e9eacce88f37e185c346bad73aa6136f738d8cdf8c3bb23cd42b071824bc66e
/path/to/limactl --version                                                 # limactl version 2.2.1
```
値が1つでも違えば止める。guest での互換性は run の最初の段階でしか確かめられない。

## 7. 鍵と公開鍵の準備（人間）
- [ ] repository・workspace・iCloud 同期の外に `~/PhantomReproKeys`（0700）を作る。
- [ ] `node -e` の1行（`stage2b-readiness-closure.md` §8.1）で Ed25519 の鍵を作る。秘密鍵の file は 0600、`wx` で上書きしない。
- [ ] 表示された SPKI base64 の公開鍵だけを Kiro に渡す（key id `hd-stage2b-runtime-validation-1`、有効期間は7日以内で人間が決める）。
- [ ] 秘密鍵は Kiro にも repository にも渡さない。署名は人間が自分の端末で行う。
- [ ] macOS の「日付と時刻を自動的に設定」が有効であることを確かめる。

## 8. private root と LIMA_HOME の準備（人間）
- [ ] `mkdir -m 700 "$HOME/PhantomReproPrivate"` と `configs ledger raw registry stage` の各 directory（0700）。`~/Desktop`・`~/Documents`・cloud folder・一時の場所は不可。
- [ ] `mkdir -m 700 /private/tmp/prv2b`（または `/private/tmp/prv2b-<id>`）。中に何も置かない。再起動で消えるので run の前に作る。
- [ ] Stage 2B の code が入った後、registry の初回の初期化（`initializeClock`）を1回だけ行い、表示された anchor を署名する payload の `registryAnchor` にする。
- [ ] `checkPrivateRuntimeRoot` が rule を返さないこと。

## 9. Policy の有効化と rollback の手順（承認の後だけ）
```sh
cd ~/Desktop/AWS/phantom-repro
git status --short                                         # 未 commit の変更が無いこと（既存の未追跡 file は除く）
shasum -a 256 docs/design/core/stage2/runtime-validation-one-vm.r4.patch    # fde6e68d…c675686
git apply --check docs/design/core/stage2/runtime-validation-one-vm.r4.patch
git apply docs/design/core/stage2/runtime-validation-one-vm.r4.patch
shasum -a 256 prep-policy.json                             # 3ab24c38…266132f
node tools/prep/check.mjs && node --test tools/prep/check.test.mjs && node tools/prep/ci.mjs
git add prep-policy.json tools/prep/check.mjs tools/prep/check.test.mjs tools/prep/fixtures/core-runner-integration-code-only-prep-policy.json tools/b2-entry/test/authorization-migration.test.mjs
git commit -m "chore: migrate authorization to Stage 2B runtime validation one VM (r4)"
```
rollback:
```sh
git revert --no-edit <有効化の commit>
shasum -a 256 prep-policy.json                             # b05b5b31…a4f5b
node tools/prep/check.mjs && node --test tools/prep/check.test.mjs
```
VM が残っていれば、rollback の前に記録した VM だけを recovery で削除して確かめる。消費した nonce と clock の記録は registry に残す（消さない）。

## 10. VM 1台の runtime validation の手順 — **NOT AUTHORIZED**

Policy r4 の承認、Stage 2B の code（OS clock の接続、入口、workload、gate の接続、Evidence の writer）の review、`evaluateReadiness` が GO の全てが揃うまで実行しない。
入口の command はまだ存在しない。順序（固定）:
1. preflight: `checkPrivateRuntimeRoot`、Lima 2.2.1、image、他の trial VM なし、registry の audit が空、clock head が整合。
2. 時計: host-clock adapter の読み取り（誤差 ≤ 1000 ms）、registry の mark より後ろでないこと。
3. 認可: 人間が `RUNTIME_VALIDATION_1VM` の payload（`registryAnchor`、`issuedAtEpochMs`、2時間以内）に署名。Runner が検証し、`RUN_REGISTERED_AT` で nonce と時計を1行で記録。
4. VM 1台: create → start → 設定の検査 → copy-in → bootstrap（install・digest・provision）→ Agent の5操作 → delete → 削除の確認。
5. 失敗・中断: recovery で記録した VM だけを削除し、registry を閉じる。
6. Evidence: `docs/evidence/stage2b/` に sanitized summary だけ（`stage2b-readiness-closure.md` §8.6）。生の出力は private root に残す。
