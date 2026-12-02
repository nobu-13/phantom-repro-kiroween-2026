# Stage 2B Runtime Validation Readiness Closure（code only）

状態: Stage 2A の Policy `CORE_RUNNER_INTEGRATION_CODE_ONLY` のまま（`prep-policy.json` SHA-256 `b05b5b31…`、変更なし）。
開始 HEAD `5b68679`、code の commit `9358f8e`。Lima・VM・guest・Agent・runtime・strace・Candidate・参照は何も実行していない（NOT_RUN）。

Human Decision（2026-11-09）: Stage 2A ACCEPTED。H-02（CPU と実際の強制の検証を条件に）、H-03（外部管理の Ed25519 鍵、
operation 単位の信頼、trusted clock、単一使用、nonce）、H-04（repository の外、制限した権限、cloud 同期の外）、H-05（人間の
macOS Terminal だけ）、H-08（archive の有無・完全性・guest 互換性の確認の後だけ）を設計として承認。実行の許可ではない。

## 1. WP1 資源の強制

| 資源 | 値 | 強制する場所と意味 | 確認（read-back）と fail-closed |
|---|---|---|---|
| VM | 1台 | 認可の `maxVms = maxTrials = 1`（`STAGE_2B_APPROVED_LIMITS`）、B2 backend の FRESH_VM_PER_TRIAL・同時1台 | 認可の値が違えば `limits_not_stage2b_approved` |
| wall | 5000 ms | guest Agent: target の起動から。超えたら process group に SIGTERM | VM の起動・copy・bootstrap・unit の準備は含まない。それらは run budget（900000 ms）と transport の timeout で縛る |
| grace | 1000 ms | SIGTERM の後、`cgroup.kill`、SIGKILL | Agent の transport timeout は `wall + grace + 30000 ms` 以上でなければ executor が拒否（`agent_timeout_below_trial_bound`） |
| memory | 512 MiB | cgroup v2 `memory.max`、`memory.swap.max = 0`、`memory.oom.group = 1` | 書いた後に読み戻し。違えば `cgroup_readback_mismatch_*` で unit を作らない |
| disk | 64 MiB | unit の tmpfs 1つ（layout T-B）。/tmp と HOME はその bind mount。tmpfs の page は unit の memory に数えられる | `memory ≥ disk + 96 MiB`（`checkResourceInvariant`、両側）。tmpfs の種類と大きさを `statfs` で読み戻し（`tmpfs_readback_mismatch`） |
| pids | 128 | cgroup v2 `pids.max` | 読み戻し |
| stdout / stderr | 各 64 KiB | Agent が保持する byte 数。超えたら target を止める（`outputLimitHit` → RESOURCE_LIMIT） | 切り詰めた stream に event が無い応答は Controller が拒否（`response_output_limit_inconsistent`） |
| CPU | 100 %（1 CPU） | cgroup v2 `cpu.max = "100000 100000"`（`cpuPercent × 1000` µs / 100000 µs）。VM は 2 vCPU なので実際の制限 | `cpuPercent` は必須で 25〜100。読み戻し。`cpu` controller が無い・委譲されない場合は `cgroup_controller_*` |

- cgroup v2 が mount されていること（`statfs` の magic `0x63677270`）、`cpu`・`memory`・`pids` が有効なことを確かめる。どれかを
  適用・確認できなければ unit は ready にならず、target は起動しない。
- 上限の値は増やしていない。H-02 の値は `STAGE_2B_APPROVED_LIMITS` に固定し、認可がそれと完全に一致する場合だけ受け付ける。
  2B Policy 案は `stage2b_limit_change` を例外なしで denied にする。
- 未確認（NOT_PROVEN）: 固定の image の kernel で `cpu.max`・`memory.oom.group`・tmpfs の memory 計上が期待どおり働くこと。
  read-back は「設定した」ことの確認で、「効いた」ことの確認ではない。効果は Stage 2B の実行で確かめる（§8）。

## 2. WP2 Lima の転送

Lima v2.2.1 の公開 source（[shell.go](https://raw.githubusercontent.com/lima-vm/lima/v2.2.1/cmd/limactl/shell.go)、
[scp.go](https://raw.githubusercontent.com/lima-vm/lima/v2.2.1/pkg/copytool/scp.go)、
[rsync.go](https://raw.githubusercontent.com/lima-vm/lima/v2.2.1/pkg/copytool/rsync.go)）を読んだ結果（要約）:
- `shell`: instance 名の後の語を1つずつ `shellescape.Quote` し、先頭の `NAME=value` 形の語は環境変数の代入として扱い、全体を
  もう一度 quote して、ssh の先で `cd / || exit 1 ; exec "$SHELL" -l -c <文>` として実行する。guest の login shell が文を解釈する。
- `copy`: guest の Lima user として ssh で動く。scp も `rsync -a` も、無い親 directory は作らない。`auto` は両側に rsync があれば rsync を選ぶ。
  `-r` で宛先が無ければ宛先そのものが複製になり、宛先が既にあれば1段深く入る。

変更（`9358f8e`）:
- copy は trial ごとに1回: `copy --backend=scp -r <stagingRoot>/<trialId> <vm>:/tmp/phantom-stage-<trialId>`。backend を scp に固定し、
  親は fresh な VM の `/tmp`（root 所有・sticky）。宛先は無いはずで、変数は trial id だけ。
- Agent は staging の何かを使う前に、lstat で集めた全 entry を `validateStageListing` で照合する: 計画どおりの path だけ、実在の
  directory / regular file、所有者は sudo を呼んだ Lima user（`SUDO_UID`）、group / other の書き込みなし、親は root 所有の sticky。
  既存の宛先による入れ子、link、余分・欠落、他の所有者は全て拒否。中身は SHA-256 で照合する。
- `shell` の語は全て shell の意味を持たない文字だけで、先頭は `sudo`（`=` を含まない）。sudo は環境を初期化する。login shell の
  profile は sudo の前に動く（その影響は NOT_PROVEN）。
- guest bootstrap（Agent と runtime は image に無い）: 各 Agent file を coreutils `install -o root -g root -m 0555|0444 -D` で root 所有の
  read-only の複製にし、`sha256sum --` の1行を host で照合する。digest が合った root 所有の複製だけを実行する。次に
  `provision-runtime.sh`（無効化した source）で runtime を入れる。

負の試験: 注入・置換・閉じていない引数・未知の bootstrap file・`sha256sum` の不正な出力（9種）・staging の想定外の配置（17種）・
置き換えた Agent file・provisioning の失敗。

NOT_PROVEN: 固定の image で scp と `install`・`sha256sum` が期待どおり動くこと、login shell の profile の影響。runtime gate は残す。

## 3. WP3 runtime の artifact

| 項目 | 値 |
|---|---|
| version / platform / arch | 26.13.0 / linux / arm64（ELF AARCH64） |
| archive / format | `node-v26.13.0-linux-arm64.tar.gz` / tar+gzip、root `node-v26.13.0-linux-arm64/` |
| SHA-256 | `439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791`（runtime-pin.ts。新しく作った値ではない） |
| provenance | 公式 `SHASUMS256.txt`（2026-11-04 に Kiro が読み、人間が独立に確認）。PGP 署名の確認は NOT_PERFORMED |
| guest の置き場 | `/opt/phantom/node`、binary `/opt/phantom/node/bin/node`（Agent の invocation と一致） |
| 展開の検査 | 置き場が未作成、archive が link でない regular file、SHA-256、全 member が root の下、絶対 path と `..` なし、種類は file / dir / link だけ、owner を持ち込まない、binary が regular file、link が tree の外を指さない、`v26.13.0 linux arm64` を報告、root 所有・read-only で配置 |

- 状態: archive は **UNMET_HUMAN_PREREQUISITE**（Kiro は archive を持たず、取得もしない）。`runtimeArchiveReadiness` は、人間が
  渡した bytes を `verifyNodeRuntimeAsset` が承認済みの pin で検証した場合だけ MET。
- host の runtime を guest に使うことはない。guest での互換性（C library など）は実行するまで NOT_PROVEN。

## 4. WP4 Human Authorization（RUNTIME_VALIDATION_1VM）

`src/runtime-validation-authorization.ts`:
- 鍵: `TRUSTED_OPERATION_KEYS`（空）。各鍵に `operations` があり、`RUNTIME_VALIDATION_1VM` を含まない鍵、`CANDIDATE_RUN` を含む鍵、
  有効期間が7日を超える鍵は拒否。B2 Smoke の `TRUSTED_HUMAN_AUTHORIZATION_KEYS` は空のまま、別物。
- 時計: trusted clock の reading（`source: TRUSTED_CLOCK`、時刻、誤差 ≤ 1000 ms）。誤差の区間全体が、認可の有効期間（2時間以内）
  と鍵の有効期間の中に入ること。`TRUSTED_CLOCK_AVAILABLE = false`。**OS の wall clock だけでは trusted clock にならない**
  （H-03 の承認に合わせ、前の判断材料の「wall clock を前提にする」案は採らない）。
- binding: eim-v2、guest Agent の digest（eim-v2 の外なので別に結ぶ。`readGuestAgentTree`）、workload digest、runtime の identity
  （pin の archive SHA-256、Lima 2.2.1、vz、承認済みの image）、private data root、監査した commit、`STAGE_2B_APPROVED_LIMITS` と完全一致。
- 単一使用: 全ての検査の後、private run registry に nonce を `RUN_REGISTERED` として fsync で記録し、読み直して記録を確かめてから
  返す。記録の失敗・例外・未確認は拒否。拒否した認可は消費しない。再送は、同じ session でも registry を開き直しても拒否。
- 結果は `executionPermission: NOT_GRANTED`、`liveGate: NOT_ENABLED`。本番の入口 `authorizeRuntimeValidation` は常に拒否し、記録に触れない。
- `CANDIDATE_RUN` は有効にしていない。秘密鍵は生成も保存もしていない（試験の鍵は試験の中で生成して捨てる）。

## 5. WP5 private runtime root

`src/private-runtime-root.ts`（純粋な判定）と `lima-host-checks.ts` の `checkPrivateRuntimeRoot`（read-only の収集）:
- root: 絶対 path、正規化、path に symlink なし、本人所有、0700。repository と重ならない。cloud 同期の folder（`~/Desktop`、
  `~/Documents`、`~/Library/Mobile Documents`、`~/Library/CloudStorage`、Dropbox、OneDrive、Google Drive、iCloud Drive）の外。
  `/`、home そのもの、`/Users/Shared`、`/tmp`、`/var/tmp`、`/var/folders`、利用者の一時 directory の外。中は `configs`・`ledger`・
  `raw`・`registry`・`stage` だけ（それぞれ 0700）。
- `LIMA_HOME`: 0700 の本人の directory、既定の `~/.lima` ではない、repository とも root とも重ならない、socket path が収まる。
- 収集は root の直下と `LIMA_HOME` だけを lstat / realpath / readdir する。無関係な一時 directory は見ない。何も作らず、消さない。
- 後始末は、この run が導出して記録した VM 名と、root / `LIMA_HOME` の内側の path だけ（`isOwnedCleanupTarget`）。

## 6. 実行の境界（execution-boundary matrix）

| 操作 | 今（Stage 2A Policy） | Stage 2B Policy 案（r2）が有効になった後 | 誰が |
|---|---|---|---|
| code と実行しない試験（runner-controller） | 可 | `runtime_validation_*` の範囲で可 | Kiro |
| 合成の runtime-validation workload の作成 | 不可（未作成） | 可（`runtime_validation_workload_authoring`） | Kiro |
| 公開鍵の登録（`TRUSTED_OPERATION_KEYS`） | 不可（空） | 可（`RUNTIME_VALIDATION_1VM` だけ） | 人間が鍵を作り、review した commit で登録 |
| trusted clock の source | 不可 | 可（`trusted_clock_source_configuration`） | 未決（§7 の H-03-a） |
| Execution Gate の接続、Agent / provisioning の有効化 | 不可 | 可（`RUNTIME_VALIDATION_1VM` だけ） | Kiro が code、人間が review |
| Lima の起動、VM 1台、guest、Agent、runtime の実行 | 不可 | 人間の Terminal だけ、署名した単一使用の認可で | 人間 |
| 2台以上の VM | 不可 | 不可（`runtime_validation_more_than_one_vm`） | — |
| Kiro による実行 | 不可 | 不可（`kiro_initiated_execution`） | — |
| Candidate / 参照の実行、`CANDIDATE_RUN` | 不可 | 不可（例外なし） | — |
| network、download、image や tool の導入 | 不可 | 不可（例外なし） | — |
| Measured Evidence、REAL_OS Evidence の発行 | 不可 | 不可（例外なし） | — |
| 共有、Studio、packaging、push、merge | 不可 | 不可（例外なし） | — |
| 生の出力を repository に置く | 不可 | 不可（`raw_private_output_in_repository`） | — |

## 7. 人間の前提条件（全て未達。Kiro は確かめていない）

| ID | 前提 | 確かめ方 |
|---|---|---|
| HP-01 | Stage 2B Policy 案 r2 の review と承認 | §9 |
| HP-02 | Ed25519 の鍵を repository・workspace の外で生成し、秘密鍵を保管。公開鍵（SPKI base64）を渡す | §8.1 |
| HP-03-a | **未決の判断**: trusted clock の source を何にするか（H-03 は trusted clock を求めるが、候補は repository に無い） | 人間の判断 |
| HP-04 | private root と `LIMA_HOME` を作る | §8.2 と `checkPrivateRuntimeRoot` |
| HP-05 | 人間が取得済みの Node.js archive と `SHASUMS256.txt` が手元にあり、SHA-256 が pin と一致 | §8.3 |
| HP-06 | 承認済みの image（SHA-256 `63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7`）と Lima 2.2.1 | §8.3 |
| HP-07 | Stage 2B の code（入口、workload、gate の接続、有効化）が review を通ること | Stage 2B の実装後 |

## 8. 人間が行う手順（Kiro は実行しない）

### 8.1 鍵（repository の外）
```sh
mkdir -m 700 "$HOME/PhantomReproKeys"
node -e 'const c=require("node:crypto");const k=c.generateKeyPairSync("ed25519");require("node:fs").writeFileSync(process.argv[1],k.privateKey.export({type:"pkcs8",format:"pem"}),{mode:0o600,flag:"wx"});console.log(k.publicKey.export({type:"spki",format:"der"}).toString("base64"))' "$HOME/PhantomReproKeys/hd-stage2b-runtime-validation-1.pem"
```
出力された公開鍵だけを Kiro に渡す。`$HOME/PhantomReproKeys` は repository の外で、iCloud 同期の外。

### 8.2 private root と LIMA_HOME
```sh
mkdir -m 700 "$HOME/PhantomReproPrivate"
for d in configs ledger raw registry stage; do mkdir -m 700 "$HOME/PhantomReproPrivate/$d"; done
mkdir -m 700 /private/tmp/prv2b
```
`/private/tmp` は再起動で消える。run の前に作り直し、run の後は §8.5 の後始末で空になっていることを確かめる。

### 8.3 archive と image の照合（読み取りだけ）
```sh
shasum -a 256 /path/to/node-v26.13.0-linux-arm64.tar.gz
grep ' node-v26.13.0-linux-arm64.tar.gz$' /path/to/SHASUMS256.txt
shasum -a 256 /path/to/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img
/path/to/limactl --version
```
期待値: archive `439e9c43…dd2791`、image `63a93bd5…22e7`、`limactl version 2.2.1`。違えば止める。

### 8.4 Policy の有効化（承認の後だけ）
```sh
cd ~/Desktop/AWS/phantom-repro
git status --short
git apply --check docs/design/core/stage2/runtime-validation-one-vm.r2.patch
git apply docs/design/core/stage2/runtime-validation-one-vm.r2.patch
node tools/prep/check.mjs
node --test tools/prep/check.test.mjs
```

### 8.5 1台の実行（Stage 2B の code の後だけ）
入口の command は Stage 2B の実装で作る（今は存在しない）。順序は固定:
1. preflight: `checkPrivateRuntimeRoot`、Lima 2.2.1、image、残っている trial VM が無いこと。
2. 認可: 人間が `RUNTIME_VALIDATION_1VM` の payload に署名（有効期間 2 時間以内）。Runner が検証し、nonce を消費する。
3. VM 1台: create → start → 設定の検査 → copy-in → bootstrap（install・digest・provision）→ Agent の5操作 → delete → 削除の確認。
4. 失敗・中断の時: 同じ入口の recovery mode で、記録した VM だけを削除し、registry を閉じる。
5. 後始末の確認: `limactl list` に trial VM が無い、`/private/tmp/prv2b` に instance が無い、registry の run が閉じている。

### 8.6 実行後に必要な Evidence（`docs/evidence/stage2b/` に sanitized summary だけ）
- runId、HEAD、eim-v2、guest Agent digest、workload digest、decisionId、nonce を消費したこと（値は書かない）、上限の値。
- 各資源の read-back の結果（closed token）、cgroup v2 / controller の確認、network deny の確認、tmpfs の確認。
- 資源の効果の確認: workload が memory・pids・disk・CPU・出力・wall の各上限に当たった時の termination cause（どの上限が
  実際に効いたか）。read-back だけでは不足（§1）。
- exit、stdout / stderr の byte 数と SHA-256（本文は書かない）、engagement の結果 token、strace の有無と版、後始末と VM 削除の確認、
  ledger digest。
- 生の stdout / stderr / trace / 鍵 / private root の中身は repository に置かない。evidenceClass は measured にしない
  （Measured Evidence と REAL_OS Evidence の発行は denied）。

### 8.7 rollback
- Policy の有効化を戻す: 有効化の commit を `git revert`（2A の Policy と `check.mjs` が戻る）。その後 `node tools/prep/check.mjs`。
- 戻す前に VM が残っていれば、§8.5 の recovery で記録した VM だけを削除し、削除を確かめる。
- 公開鍵の登録を戻す（revert）。秘密鍵は人間が破棄するか offline で保管する。消費した nonce は registry に残し、再利用しない。
- private root は人間が中身を確かめてから扱う（Kiro は読まない・消さない）。

## 9. Stage 2B Policy 案 r2（未適用）

r1（`5b68679` の `runtime-validation-one-vm.patch`）からの変更:
- basis を `{stage2bReadinessCommit: 9358f8eb0369a54bd9eac8c4e15044ce25f3d0f2, authorizedBy: human, date: 2026-11-09}` に。
- Allowed の `wall_clock_assumption_recording` を `trusted_clock_source_configuration` に替えた（H-03: OS の wall clock だけでは不可）。
- 鍵の例外を `TRUSTED_OPERATION_KEYS`（operations は `[RUNTIME_VALIDATION_1VM]` だけ）に向け直し、`TRUSTED_HUMAN_AUTHORIZATION_KEYS` は空のまま。
- 人間の実行の scope に、macOS Terminal、durable な消費、Agent digest、`STAGE_2B_APPROVED_LIMITS`（CPU を含む）の適用と読み戻しを明記。
- denied に `stage2b_limit_change` を追加（113件）。試験で上限の定数の行が変わらないことを検査する。
- 例外なしの検査に packaging・publication・auto update・telemetry・repository 設定・保護 path・UI を追加。

| artifact | SHA-256 |
|---|---|
| `proposed-prep-policy.stage2b.r2.json` | `6eba1398851fc7b2da125b81d32bcfd25ba980ceb448c8dade26264ab5610b47` |
| `runtime-validation-one-vm.r2.patch`（5 file、+692 / −98） | `1ae443d61408f3c75b801066433e05948e46cc50f21209186f34d56d580015c6` |

r1 の artifact は変更せず履歴として残す（適用しない）。

検証（一時 repository、`git archive HEAD`（`9358f8e`）＋ r2 patch、2026-11-09、Node v26.8.1）:

| コマンド | 終了コード | 結果 |
|---|---|---|
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95` |
| `node --test tools/prep/check.test.mjs` | 0 | 136 pass / 0 fail |
| `node tools/prep/ci.mjs` | 0 | `PREP_CI_ENTRY_OK` |
| `node --test tools/b2-entry/test/` | 0 | 155 pass |
| 提案 artifact との byte 一致の試験 | 0 | pass。artifact を `{}` にすると fail |
| 別の一時 repository へ `git apply` | 0 | 5 file が byte 一致、`prep-policy.json` は r2 artifact と byte 一致、そこで check 95・check.test 136 |
| 作業 tree へ `git apply --check` | 0 | OK（適用はしていない） |

負の試験（一時 repository、1つずつ置いて `check.mjs`）: Allowed に `real_candidate_execution`、denied から
`generated_candidate_execution`・`reference_fixture_execution`・`candidate_run_authorization_enablement`・`network_access`・
`measured_evidence_issuance`・`sharing`・`apps_studio_change`・`packaging_or_distribution`・`git_push`・`pr_merge` の削除、例外の
paths を `**`、`generated_candidate_execution` への例外の追加、scope の「1台」を「24台」に、凍結した 2A を live に戻す: 全て exit 1。
対照（違反なし）: exit 0。一時 repository は削除した。

## 10. 残る制限

1. 合成の runtime-validation workload は作っていない（Stage 2A の Policy の範囲外）。workload digest は未定。
2. `RUNTIME_VALIDATION_1VM` の入口と live gate の接続は作っていない。実行の定数は全て `false` のまま。
3. trusted clock の source は無く、候補も未決（HP-03-a）。それまで認可は通らない。
4. 資源の read-back は設定の確認で、効果の確認ではない（§1、§8.6）。
5. Lima の `shell` / `copy` の実挙動、`install`・`sha256sum`・`setpriv`・`nft` の有無、login shell の profile の影響、runtime の guest 互換性、
   strace の path と版は NOT_PROVEN。
6. Node.js の archive の PGP 署名は確認していない（NOT_PERFORMED）。
