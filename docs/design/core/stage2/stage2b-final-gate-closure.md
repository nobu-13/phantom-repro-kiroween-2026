# Stage 2B Final Gate Closure（code only）

状態: live Policy は Stage 2A `CORE_RUNNER_INTEGRATION_CODE_ONLY` のまま（`prep-policy.json` SHA-256
`b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b`）。開始 HEAD `baa99ba`、code の commit
`d2f823df1e765c25f70191126fce46eb9a5a5d6f`。Lima・VM・guest・Agent・runtime・Candidate・参照は何も実行していない。network も使っていない。

Human Decision（HP-03-a）: macOS の host の system clock を、明示した host / operator の信頼の前提のもとで、局所的に
信頼する時刻源として使う。独立した trusted-time の証明（attestation）は主張しない。1000 ms の許容誤差は維持する。

## 1. 時計（WP1）

`src/host-clock.ts`:
- `HOST_CLOCK_TRUST`: source `MACOS_HOST_CLOCK`、trust `LOCAL_HOST_OPERATOR_ASSUMPTION`、`independentAttestation: NONE`。前提は
  「host OS の時計が人や software によって任意の値にされていない」「macOS の時刻の自動設定が有効」「1人の operator が macOS
  Terminal で実行する」。
- 1回の読み取りは2つの sample（wall clock と monotonic clock）で挟む。誤差 = 挟んだ時間 + wall と monotonic の進みの差 + 1 ms。
  1000 ms を超えれば拒否（`clock_reading_too_slow`）。
- 拒否する観測: wall の後退、monotonic の後退、読み取りの間で wall と monotonic の進みが 1000 ms を超えて食い違う（jump）、
  不正な sample、source の例外。1度拒否した adapter は以後すべて拒否（`clock_adapter_faulted`）。
- 経過時間は monotonic clock だけで測る（`elapsedMs`）。adapter が発行した reading だけを受け付け、似せた object は拒否。
- 認可（`runtime-validation-authorization.ts`）: payload に署名された絶対時刻 `issuedAtEpochMs` を追加（`issuedAt ≤ notBefore`）。
  reading の誤差の区間全体が `notBefore`〜`notAfter` の内側、`notAfter − issuedAt ≤ 2 時間`、reading が `issuedAt` より前なら
  `clock_before_issuance`。期限切れ・未来は拒否。nonce の durable な消費（private run registry）は変更なし。
- OS の clock への接続は書いていない（`HOST_CLOCK_SOURCE_BOUND = false`）。src の境界の試験が clock の token を独立した1 module 以外で
  禁じるため、接続は Stage 2B Policy の例外（`host_clock_adapter_binding`、`host-clock-source.ts` の1 file と境界の試験の対応する行）で行う。
  本番の認可は無効のまま。

限界:
- 最初の読み取りの前から一定量ずれている時計は検出できない（前提で扱う）。
- run と run の間の時計の後退は検出できない。durable な時刻の上限記録（high-water mark）は無い。**残る人間の判断**: Stage 2B の
  code でそれを registry に加えるか、この限界を受け入れるか。
- 署名した `issuedAtEpochMs` は人間の端末の時計の値で、独立の証明ではない。

## 2. CPU と資源の一貫性（WP2）

- `cpuPercent` の意味は「VM の CPU 1つに対する割合」。cgroup v2 の `cpu.max` は `"(cpuPercent × 100000 / 100) 100000"`。Controller の
  `cpuMaxFor` と Agent の `cpuMaxValue` は同じ式で、25〜100 の整数以外には値を返さない（丸め・切り詰めなし）。25〜100 の全値で一致を試験。
  100 % は `"100000 100000"`、VM は 2 vCPU なので実際の制限になる。Agent は値が無ければ unit を作らず、書いた文字列を読み戻して比べる。
- Stage 2B は固定: `checkStage2bTrialLimits` は `STAGE_2B_APPROVED_LIMITS` と完全一致だけを受け付ける（cpu 50 % なども拒否）。
- 認可の limits の不一致を修正: 以前は grace が 60000 ms まで、stream・memory・CPU が広い範囲で通っていた。今は per-trial の部分を
  Controller / Agent と同じ `checkTrialLimits` で検査する（grace ≤ 10000、stream ≤ 1 MiB、memory ≥ disk + 96 MiB、CPU 25〜100）。
- 他の意味（試験で固定）: memory.max = MiB × 1048576 byte、swap 0、oom.group 1、tmpfs は `size=<diskMiB>m`（MiB）で 1つ、byte で読み戻し、
  pids.max、出力は上限の byte まで保持し超えたら停止、wall は target の起動から、grace の後に cgroup.kill。VM の起動は wall に含まない。

## 3. runtime と image の前提（WP3）

| artifact | 記録された値 | 出典 |
|---|---|---|
| Node.js | `node-v26.13.0-linux-arm64.tar.gz`、SHA-256 `439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791` | runtime-pin.ts（公式 SHASUMS256.txt、人間が独立に確認、PGP 未確認） |
| guest image | `ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img`、SHA-256 `63a93bd5a8d76e33b15ceb5daa3657bd79be804748051ab178e643b0f5da22e7` | `tools/b1/config/pins.json`（decidedBy human、2026-11-03） |
| Lima | `lima-2.2.1-Darwin-arm64.tar.gz`、SHA-256 `9e9eacce88f37e185c346bad73aa6136f738d8cdf8c3bb23cd42b071824bc66e`、`limactl version 2.2.1` | 同上 |

新しい値は作っていない（試験が pins.json と runtime-pin.ts との一致を検査）。どの file も存在を仮定しない。`externalArtifactReadiness` は
人間の報告が全て記録と完全一致する場合だけ `REPORTED_MATCHING`、欠けていれば `UNMET_HUMAN_PREREQUISITE`、違えば `MISMATCH`。
runtime の準備は **NOT_PROVEN**（実際の file の確認と、guest での実行まで）。

人間の確認（読み取りだけ。期待値と違えば止める）:
```sh
shasum -a 256 /path/to/node-v26.13.0-linux-arm64.tar.gz           # 439e9c43…dd2791
grep ' node-v26.13.0-linux-arm64.tar.gz$' /path/to/SHASUMS256.txt   # 同じ値
tar -tzf /path/to/node-v26.13.0-linux-arm64.tar.gz | grep -v '^node-v26.13.0-linux-arm64/' | head -1   # 何も出ない
tar -xzOf /path/to/node-v26.13.0-linux-arm64.tar.gz node-v26.13.0-linux-arm64/bin/node | head -c 20 | xxd
#   7f45 4c46 0201 01（ELF64、little-endian）、offset 0x12 が b7 00（AArch64）
shasum -a 256 /path/to/ubuntu-26.04-server-cloudimg-arm64-2026-09-27.img   # 63a93bd5…22e7
shasum -a 256 /path/to/lima-2.2.1-Darwin-arm64.tar.gz                      # 9e9eacce…c66e
/path/to/limactl --version                                                 # limactl version 2.2.1
```
guest での互換性（C library、kernel、cgroup v2 の controller、`install`・`sha256sum`・`setpriv`・`nft`・`strace` の有無）は、VM を
動かさない限り確かめられない。Stage 2B の run の最初の段階（provisioning と `verify-runtime`）で確かめ、失敗は NO-GO として止める。

## 4. private root と LIMA_HOME（WP3）

| | private data root | LIMA_HOME |
|---|---|---|
| 場所 | repository の外、人間が選ぶ。一時・cloud 同期・共有の場所は不可 | 指定した一時 directory `/private/tmp/prv2b` または `/private/tmp/prv2b-<id>` だけ（`LIMA_HOME_PATTERN`） |
| 所有と権限 | operator の uid、0700。中は `configs`・`ledger`・`raw`・`registry`・`stage`（各 0700）だけ | operator の uid、0700。中は Lima 自身の `_config`・`_networks` だけ。preflight で instance があれば拒否 |
| lifecycle | run をまたいで残す（ledger、消費した nonce、生の出力、staging、VM 設定） | run ごと。人間が run の前に作る。再起動で消える |
| 後始末 | Runner は消さない。ledger と registry は追記、raw と configs は1回だけ書く。保持は人間の判断 | Runner は自分が作って記録した VM instance だけを削除する。directory 自体は人間が消す |

`checkPrivateRuntimeRoot` は root の直下と LIMA_HOME の直下だけを読む（無関係な一時 directory は見ない）。重なり（root と LIMA_HOME、
repository、`~/.lima`）は拒否。

## 5. Stage 2B Policy（WP4）

basis: Policy の慣例（Stage 2A の H-16 と同じ）で、patch を含む commit は自分自身を指せないため、検証した最新の準備 commit
`d2f823df1e765c25f70191126fce46eb9a5a5d6f` を basis にした。r2（basis `9358f8e`）は HEAD の code と合わないので使わない。r1 と r2 は履歴として残す。

r2 からの変更:
- Allowed の `trusted_clock_source_configuration` を `host_clock_adapter_binding` に替え、例外の scope を HP-03-a どおりにした
  （macOS host clock、局所の信頼の前提、attestation を主張しない、1000 ms・後退と jump の検査・署名した発行時刻を維持）。paths は
  `host-clock.ts`・`host-clock-source.ts`・`runtime-validation-authorization.ts`・`test/boundary.test.ts`。
- 人間の実行の scope に「`evaluateReadiness` が GO」「repository の外の private data root」「指定した一時 LIMA_HOME」を追加。
- private data root の scope に「一時・cloud 同期の外、決まった中身、Runner は消さない」を追加。

| artifact | SHA-256 |
|---|---|
| `proposed-prep-policy.stage2b.r3.json`（適用後の `prep-policy.json`） | `c360106bee61f6dd1e8d3bfa44fd530bd71b96fbbf810943bb4ad1b1f6935fbf` |
| `runtime-validation-one-vm.r3.patch`（5 file、+694 / −98） | `d6e84747e0098a16fc23563bdafa77bcd1e5c858393186088b513462d9b0c180` |
| 凍結する Stage 2A Policy（patch が作る fixture、現行と byte 一致） | `b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b` |

構成: phase `core-runner-runtime-validation-one-vm`、scope `CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM`、Allowed 16、Denied 113（現行 104 を
同じ順で保持＋9）、例外 24（denied の順）。Candidate・参照の実行、`CANDIDATE_RUN`、network・download、Measured / REAL_OS Evidence、
共有、Studio、packaging、push、merge は例外なしで denied。

検証（isolated な一時 repository、`git archive HEAD`＋patch、2026-11-09、Node v26.8.1）:

| 試験 | 結果 |
|---|---|
| `node tools/prep/check.mjs` | exit 0、95 checks |
| `node --test tools/prep/check.test.mjs` | 136 pass / 0 fail |
| `node tools/prep/ci.mjs` | `PREP_CI_ENTRY_OK` |
| `node --test tools/b2-entry/test/` | 155 pass |
| 提案 artifact との byte 一致 | pass。artifact を `{}` にすると fail |
| 別の一時 repository への適用 | 5 file が byte 一致、`prep-policy.json` は r3 artifact と byte 一致、そこで check 95・check.test 136 |
| rollback: `git apply -R` | 残る変更 0、`check.mjs` exit 0 |
| rollback: 有効化の commit を `git revert` | tree が base と同一、`prep-policy.json` は `b05b5b31…`、check 95・check.test 130（Stage 2A の試験） |
| 作業 tree への `git apply --check` | OK（適用していない） |

負の試験（1つずつ置いて `check.mjs`、全て exit 1、違反なしの対照は exit 0）: Allowed に `real_candidate_execution`。denied から
`generated_candidate_execution`・`reference_fixture_execution`・`candidate_run_authorization_enablement`・`network_access`・
`node_runtime_download`・`measured_evidence_issuance`・`sharing`・`apps_studio_change`・`packaging_or_distribution`・`git_push`・
`pr_merge`・`stage2b_limit_change`・`kiro_initiated_execution` の削除。例外の paths を `**`。`generated_candidate_execution` への例外の追加。
時計の例外から「attestation を主張しない」を削除。許容誤差を 5000 ms に。basis を `9358f8e` に。r2 を live に。凍結した 2A を live に。

## 6. GO / NO-GO（WP5）

`src/runtime-validation-readiness.ts`: 16項目、全て必須。GO は全項目が VERIFIED の時だけ。UNKNOWN・NOT_VERIFIED・欠落・不正・未知の
項目は NO-GO。`staticReadinessFacts` は code と live Policy だけから判定し、外部の確認や run が要るものを VERIFIED にしない。

現状（試験で検査）: **NO-GO**。

| 項目 | 確認方法 | 現状 |
|---|---|---|
| Policy identity | live `prep-policy.json` が r3 と byte 一致、`check.mjs`・`check.test.mjs` が通る | NOT_VERIFIED（live は Stage 2A） |
| Human Authorization | 署名した `RUNTIME_VALIDATION_1VM` の envelope が `authorizeRuntimeValidationCore` の全 binding で通る | NOT_VERIFIED |
| Trusted key | `TRUSTED_OPERATION_KEYS` に review した公開鍵1つ、operations `[RUNTIME_VALIDATION_1VM]`、7日以内 | NOT_VERIFIED（空） |
| Trusted clock | adapter が OS の clock に接続され、読み取りが 1000 ms 以内で成功 | NOT_VERIFIED（未接続） |
| Nonce registry | private root で registry が開き、`audit()` が空、nonce が未使用 | UNKNOWN |
| Node.js archive | `shasum` が pin と一致、`verifyNodeRuntimeAsset` が承認済み pin で VERIFIED_OFFLINE | UNKNOWN（人間の前提） |
| Lima binary | `--version` が 2.2.1、archive の SHA-256 が pins.json と一致、host check が空 | UNKNOWN |
| Guest image | `shasum` が `63a93bd5…22e7`、host check が空 | UNKNOWN |
| Private root | `checkPrivateRuntimeRoot` が rule を返さない | UNKNOWN（未作成） |
| LIMA_HOME | 同上（指定 path、0700、instance なし） | UNKNOWN（未作成） |
| VM limit | 認可の limits が `STAGE_2B_APPROVED_LIMITS`（1台）、preflight に他の trial VM なし | UNKNOWN |
| CPU / memory / disk / PIDs | code: 適用と読み戻し。効果: run の Evidence | NOT_VERIFIED（効果は NOT_PROVEN） |
| Network denial | code: netns と drop の counter。効果: Evidence で egress 0 | NOT_VERIFIED |
| Workload identity | 合成の workload が repository にあり、digest が署名した `workloadDigest` と一致 | NOT_VERIFIED（未作成） |
| Cleanup ownership | 記録した VM と root / LIMA_HOME の内側だけを削除 | UNKNOWN（実の Lima home では未確認） |
| Evidence collection | `docs/evidence/stage2b/` の sanitized summary の writer が review 済み | NOT_VERIFIED（未作成） |

## 7. 人間の前提条件

1. Stage 2B Policy r3 の review と承認（§5）。
2. 時計の残る判断: run 間の後退を検出する durable な時刻の記録を Stage 2B の code に加えるか、限界として受け入れるか（§1）。
3. Ed25519 の鍵を repository・workspace の外で生成し、公開鍵だけを渡す（手順は `stage2b-readiness-closure.md` §8.1）。
4. macOS の「日付と時刻を自動的に設定」が有効であることを operator が確かめる（§1 の前提）。
5. archive・image・Lima の確認（§3）。
6. private root と LIMA_HOME の作成（`stage2b-readiness-closure.md` §8.2。LIMA_HOME は `/private/tmp/prv2b`）。
7. Stage 2B の code（OS clock の接続、入口、workload、gate の接続、Evidence の writer）の review。

## 8. 残る NOT_PROVEN

Lima の `shell` / `copy` の実挙動、login shell の profile の影響、`install`・`sha256sum`・`setpriv`・`nft`・`strace` の guest での有無と版、
cgroup v2 の CPU・memory・pids・oom.group と tmpfs の計上の効果、network deny の効果、runtime の guest 互換性、archive の PGP 署名、
host clock の正しさ（前提で扱う）。
