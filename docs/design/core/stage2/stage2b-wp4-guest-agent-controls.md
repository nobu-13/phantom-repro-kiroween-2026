# Stage 2B WP4: guest Runner Agent の資源と network の制御（実装済み・非実行・Agent は無効のまま）

| 項目 | 値 |
|---|---|
| 基準の commit | `737caf9` |
| 決定 | HD-0001（例外 `runner_agent` → `guest_agent_runtime_validation_enablement`、`runner_controller_integration`） |
| Policy | `24366323…`（変更なし） |
| code の commit | `661a1a83626d194e27715f68176c1527ff0f9b2e` |
| guest Agent の tree の digest | `sha256:c95eeee369bc460c1734a2edc70ce5ab337324b463b56879aadedb75633ff028`（変わった。run のときに Human が署名する `guestAgentDigest` はこの値） |

workload、guest の process、VM、Lima、network は実行していない。`AGENT_EXECUTION_ENABLED` は false のまま（HG-WP4-1）。本番の入口は REFUSED。

## 1. 実装

**`guest-agent/protocol.ts`（pure。`node:crypto` だけ）:**
- **RV の request:**
  - format は `guest-agent-rv-request/v1`、operation は `RUNTIME_VALIDATION_1VM`。
  - 項目は `trialId`、`workload`（WP3 の id、SHA-256、4145 byte、`/phantom/rv/workload-v1.mjs`）、`limits`（Stage 2B の trial の値とだけ一致）、`network: 'deny'`。
  - bundle、scenario、cell、自由な invocation は持たない。Candidate の項目が一つでもあれば `candidate_or_reference_request_refused`。
  - framing は既存の request と同じ canonical なもの。
- `validateRvStageListing`：RV の staging の構成（workload の 1 file と request と bootstrap だけ）。
- `rvControlPlan`：承認値から、制御ごとに正確な read-back の期待値を作る。cgroup の cpu.max / memory.max / swap 0 / oom.group / pids.max /
  controller、tmpfs の型と大きさ、netns の link（loopback だけ）/ lo UP / route なし、egress の drop table / counter 0、run の
  wall / grace / stdout / stderr。
- `verifyRvControls`：観測がない値は UNVERIFIABLE、違えば MISMATCH、想定外の名前は拒否。
- `nftRulesetIsPhantomEgressDrop`：読み返した nft の JSON が、載せた table と完全に一致すること。
- `rvTrialResponse`：計画した値、run の前と後の read-back、測った使用量（別の欄）、run の事実、cleanup を返す。

**`guest-agent/main.ts`:**
- `CANDIDATE_REQUESTS_ACCEPTED = false` を加えた。有効にした後も、RV 以外の request は Candidate の parser より前で拒否する。
- RV の経路 `rvMain`（state は別の file）:
  - verify-runtime → install-bundle（SHA-256 と大きさを照合して 0444 で配置し、読み返す）→ prepare-unit → run-trial（一度だけ）→ cleanup-unit。
  - 既存の cgroup と tmpfs の処理は `applyCgroup` / `applyTmpfs` に切り出して共有した。Candidate の経路の挙動は変えていない。
  - netns は loopback だけで、dummy の link も route もない。その上に数える drop table を載せる。
  - 制御は三回読み返す（`readRvControls`）。準備の後、起動の直前（違えば run を拒否）、run の後（cleanup の前）。
  - 測った使用量（memory.peak、pids.peak、cpu の usage_usec、egress、oom_kill、pids の max）は別の欄に入れ、観測できなければ null。
  - 起動するのは固定の invocation `[node, /phantom/rv/workload-v1.mjs]` だけ。request の値は使わない。
  - timeout、grace、cancel、出力の上限は、既存の run の loop を再利用する。

**`guest-agent/unit-init.sh`:**
- RV の分岐を加えた。受ける引数は正確に `[node, /phantom/rv/workload-v1.mjs]` の二つ。
- `/phantom/rv` を読み取りだけで bind し、/tmp と HOME は unit の tmpfs にする。Runner の state は隠す。
- 権限のない user で、環境変数を空（`env -i`）にして起動する。

**`src/runtime-validation-guest.ts`（Controller の側、pure、guest-agent を import しない）:**
- request を作る。値は `STAGE_2B_APPROVED_LIMITS` と WP3 の contract から取る。
- 同じ制御の計画を持ち、応答を厳密に parse する（大きさ、framing、schema、trial と request の digest、計画が承認値と同じこと、
  stream の数と byte の一致、測った値は自然数か null）。
- 制御の状態は、観測した値から Controller の側で計算し直す（guest が付けた状態は信用しない）。
- `assessRuntimeValidationTrial`：`CONTROLS_AND_WORKLOAD_VERIFIED` になる条件は次のすべて。
  - runtime と workload の検証。
  - run の前と後の全制御が VERIFIED。
  - WP3 の `classifyWorkloadOutcome` が SUCCESS。
  - unit の削除。
  - 登録された guest。
- 結果に `productionEvidence: false` を付ける。本番の guest の authority は、この scope にはない。test double は `src/testing/` だけが登録する。

**`src/runtime-validation-readiness.ts`:** `resource_controls_available` は、Agent が有効なとき、さらに `CANDIDATE_REQUESTS_ACCEPTED = false` を
要求する。今の basis は変わらない（Agent が無効なので先に止まる）。

**`src/runtime-validation-workload.ts`:** contract に `size: 4145` を加えた（file の大きさと試験で照合する）。

## 2. 資源と network の隔離の contract

| 制御 | 適用 | read-back の期待値 | 欠けたら |
|---|---|---|---|
| CPU | `cpu.max` | `100000 100000`（100 %） | UNVERIFIABLE / MISMATCH で NOT_VERIFIED |
| memory | `memory.max`、`memory.swap.max`、`memory.oom.group` | `536870912`、`0`、`1` | 同上 |
| pids | `pids.max` | `128` | 同上 |
| controller | subtree_control | `cpu memory pids` | 同上 |
| disk | unit の tmpfs（`size=64m,nosuid,nodev`） | 型 `01021994`、`67108864` byte | 同上 |
| network namespace | 新しい netns、lo だけ UP | link は `lo` だけ、`UP`、lo 以外の route なし | 同上 |
| 外向きの制限 | inet phantom の output の chain（lo は accept、他は counter つきの drop） | `phantom-egress-drop`、counter `0`（run の後も） | 同上 |
| timeout と取り消し | wall 5000 ms → TERM → grace 1000 ms → `cgroup.kill`、SIGTERM で取り消し | `run.wallMs`、`run.graceMs` | — |
| 出力 | 保持は 65536 byte まで、超えたら停止 | `run.stdoutBytes`、`run.stderrBytes` | 切り詰めは INVALID |

- 承認値は一つの源から来る。`STAGE_2B_APPROVED_LIMITS` が request と Controller の計画の源で、Agent の計画とは試験で byte まで一致させる。
- 測った使用量は設定値と混ぜない。

## 3. 試験（非実行）

新しい `test/stage2b-guest-controls.test.ts`（9 件）:

| 要件 | 試験 |
|---|---|
| 正しい資源の制御 | request、workload、limits、invocation、制御の計画が両側で一致する。期待値の具体的な値。完全な read-back は両側で VERIFIED。成功の評価には、測った値が別にそのまま入る |
| limits の欠落と変更 | 8 つの limit をそれぞれ ±1 または欠落にすると拒否 |
| network namespace の検証の失敗 | link に d0 や eth0、lo が DOWN、route がある、nft が別、egress 3、route の欠落は NOT_VERIFIED（run の前でも後でも） |
| cgroup の制御の欠落 | pids.max や cpu.max の欠落、controller の不足、memory / swap / cpu の値の違い |
| workload の digest が不正 | SHA-256、大きさ、path、id の変更は `rv_workload_not_reviewed` |
| Candidate と参照の拒否 | bundle、cell、scenario、任意の invocation（`/bin/sh -c id`）、bundleDigest。operation が CANDIDATE_RUN / B2_SMOKE_1VM / reference のもの、Candidate の format。main.ts では、無効の gate → RV → Candidate の拒否 → Candidate の parser の順。unit-init.sh は固定の二つの引数と空の環境だけ |
| timeout と取り消し | TIMEOUT と CANCELLED は NOT_VERIFIED |
| 出力の切り詰め | 70000 byte は INVALID。stderr ありも INVALID。FAIL と NOT_RUN も検査する |
| read-back の不一致 | guest が VERIFIED と偽っても、Controller が計算し直して拒否する。計画を書き換えた応答、他の trial、framing の破れ、数の合わない stream も拒否する |
| 失敗の後の recovery と cleanup | unit を消せない、runtime や workload が未検証なら NOT_VERIFIED。cleanup は、制御と使用量を読んでから unit を消す。起動の直前に読み返して、違えば run を拒否する |
| 境界 | src は guest-agent を import しない。test double を登録するのは testing だけ。`APPROVED` の guest はない。protocol は pure。入口は REFUSED |

既存の試験の更新は `stage2b-workload.test.ts` の一か所だけ（workload の guest path を data として書く module を許す）。

**結果:**
- typecheck exit 0。
- `npm test`: node:test 952 pass（943 + 9）、Vitest 371、generator 55。
- check 95、check.test 136、ci 136、b2-entry 155、test:b1 107 / 2 skipped。fail はすべて 0。
- `sh -n unit-init.sh` は問題なし。
- Policy と pin した試験は変更なし（`7183ddaf…`、`0bb18d1a…`）。

**mutation**（どれも試験が失敗した）:
- Candidate の拒否、limits の照合、workload の照合を外す。
- run の後の制御の要求、guest の authority を外す。
- UNVERIFIABLE を VERIFIED とみなす。取り消しの扱いを外す。
- 起動の直前の read-back を外す。
- `CANDIDATE_REQUESTS_ACCEPTED = true` にする。

## 4. 安全と失敗の分析

- **fail closed:**
  - どの制御も、読めなければ UNVERIFIABLE、違えば MISMATCH で、どちらも成功にならない。
  - guest の付けた状態は使わず、観測した値だけで判定する。
  - 準備、起動の直前、run の後のどれか一回でも検証できなければ、成功の評価にならない。
- **network:**
  - netns に lo 以外の link も route もないので、外向きの接続は経路がなく失敗する（ENETUNREACH）。
  - drop table と counter は二重の防御で、run の後に counter が 0 でなければ MISMATCH。
  - 効果の証拠は構造の検査（link、route、table）と counter で、能動的な probe はない（HG-WP3-2）。
  - WP3 の workload の検査（見える interface が `lo` だけ）は、この loopback だけの設計と一致する。Candidate の unit（dummy の d0 がある）では
    一致しない。
- **TOCTOU:**
  - 制御は、起動の直前に読み返す。run の間の変更は、run の後の read-back で検出する（防ぎはしない）。
  - cgroup と netns を変えられるのは guest の root で、Agent 自身が root で動く。guest の root を信頼する前提は既存の B2 と同じ。
- **test double:** 登録した test の guest でも `productionEvidence: false`。本番の guest を承認する code はない。
- **Candidate:** 有効にした後でも、Candidate の request は parser の前で拒否する。Candidate の経路の source は残るが、届かない。

## 5. 残る Human Gate

| id | 内容 |
|---|---|
| HG-WP4-1 | Agent の有効化（`AGENT_EXECUTION_ENABLED = true`）は実行の gate なので、この WP では行っていない。別の Human review と決定が要る。readiness の `resource_controls_available` は、それまで NOT_VERIFIED のまま |
| HG-WP4-2 | 本番の guest の authority（`APPROVED`）と、実際の transport からの応答の取り込みは WP6。ここでは作っていない |
| HG-WP4-3 | guest の道具と kernel の前提を、承認済みの image で確かめる必要がある（`ip`、`nft`、`unshare`、`mount`、`setpriv`、cgroup v2 の `memory.peak` / `pids.peak`、`nft -j` の JSON の形）。道具の install は Denied（HG-WP0-2） |
| HG-WP4-4 | guest Agent の digest が変わった。run の時の `guestAgentDigest` には新しい値を使う |
| HG-WP0-1〜3 | GO の前の Lima の呼び出し、guest への runtime と Agent の配置、OS の primitive の公開（未決） |
| WP2 の follow-up | P1：`APPROVED` の writer の authority が静的な制限だけに頼っている。P1：reconcile が証拠を残さない。P2：実際の VM の構成の検査（WP6 の前に解決する） |
| HG-WP3-1 | readiness への workload の束縛は、pin した試験と衝突する |
| HG-WP3-2 | network の証明の限界（能動的な probe はない。上の分析） |

## 6. 残る制限

- `main.ts` と `unit-init.sh` の I/O は、静的に検査しただけで、一度も実行していない。cgroup、netns、nft、tmpfs が期待どおりに振る舞うかは、
  run でしか示せない。
- `ip -o link` の出力の解析と `nft -j` の JSON の形は、guest の版に依る。違えば UNVERIFIABLE / MISMATCH になる（fail closed）。
- 測った使用量は kernel の counter で、観測できなければ null。acceptance の判定（WP7）はまだない。

## 7. Human Review の要点

- **review の対象:** commit `661a1a8`（guest-agent 3 file、src 4 file、試験 2 file）。
- **受け入れ基準:**
  - 既存と新しい試験が通る。制御と検証は同じ承認値を使う。
  - 検証されていない制御は、適用済みとして受けない。
  - 入口は REFUSED。Policy と pin した試験は変えていない。何も実行していない。
  - 以上をすべて満たした。
- **決めてほしいこと:** HG-WP4-1（Agent の有効化）、HG-WP4-3（guest の前提の確認の仕方）、上の未決。
- **次の候補:** WP7（実行後の acceptance）。ここで止めている。
