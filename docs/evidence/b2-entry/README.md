# B2 Entry Closure evidence（host-executed probes）
状態（2026-11-05）: 94-VM Full Actual Host Probe = ACCEPTED（runId `b2e-20261105T025842Z-84267`、harness `c46051b0f80a22567c917fcb124e01527c2d7554`、Human Gate = SANITIZED_EVIDENCE_ACCEPTED_WITH_LIMITATIONS）。94 / 94 VM = ALL_DELETED。EC-01 = CLOSED、EC-02 = ACCEPTED_WITH_LIMITATIONS、EC-03 = ACCEPTED_WITH_NOTES。Path Shadow Resistance = NOT_MEASURED。`selectedMethod = null`、Resource Defaults = NOT_ADOPTED。RC-10 / RC-11 / H-A1 = NOT_PROVEN。sanitized summaryの写しとHuman Reviewの記録は `history/2026-11-05-run-b2e-20261105T025842Z-84267-harness-c46051b/`。方式の選定（EC-02）と資源の既定値の採用（EC-03）は次のB2E.11 Human Gateで判断する。
B2E.11 Human Decision（2026-11-05）= `B2E11_CONDITIONALLY_APPROVED`（記録: `.kiro/specs/02-isolated-runner-evidence/b2e-11-human-decision-record.md`）: EC-01 = DECIDED（Node.js 26.13.0 linux-arm64、pin不変）、EC-02 = DECIDED（Primary `strace -f`。fanotifyは比較・将来の代替、inotifyはSUPPLEMENTAL_ONLY）、EC-03 = 初期設計基準だけで製品の既定値は未採用（wallの上限・予算などが未決）。このdirectoryの測定summaryは変更しない（`selectedMethod = null`・`adopted = false` は測定の時点の記録として残る）。CPUの中央値のCorrigendumは記録の §4.2。
初回Actual Host Probe（runId `b2e-20261104T065235Z-83987`、harness `6530a70`）= COMPLETED は `history/2026-11-04-run-b2e-20261104T065235Z-83987-harness-6530a70/` に保存済み（変更しない）。
B2 Product Implementation: NOT_AUTHORIZED。Measured Verification: DISABLED。Final Isolation Backend: APPROVED_WITH_LIMITATIONS（B1、変更しない）。Trial Model: FRESH_VM_PER_TRIAL。

この段階はB2の実装の前に残る3つのempirical decision（EC-01 Node.js runtime pin、EC-02 engagement tracerの比較、EC-03 資源のpolicyの測定）を、実測できる形に準備するだけである。方式・値は決めない。summaryの `decisionState` は常に `HUMAN_REVIEW_REQUIRED` で、engagementの方式を自動で選ばず（`selectedMethod: null`）、資源の値を採用しない（`adopted: false`）。

## 実行の手順（Human Authorizationの後だけ。Sandboxの外のTerminal、repositoryのroot）
```sh
bash tools/b1/bootstrap-assets.sh                              # 既存（B1）。LimaとUbuntu imageが検証済みなら再取得しない
bash tools/b2-entry/bootstrap-node.sh --authorized-actual-run --authorized-commit <HUMAN_APPROVED_SHA>    # USER_EXECUTED_NETWORKED_STEP: 公式のSHASUMS256.txtとarchiveを取得・照合
bash tools/b2-entry/run-entry-probes.sh --authorized-actual-run --authorized-commit <HUMAN_APPROVED_SHA>  # USER_EXECUTED_LOCAL_STEP: 取得済みのassetだけで実測
```
`<HUMAN_APPROVED_SHA>` は独立Human Reviewで監査したharnessの40文字のcommit SHA（小文字hex）だけ。branch名・短縮SHA・`HEAD` などのref式は `AUTHORIZED_COMMIT_MALFORMED`、引数が無ければ `AUTHORIZED_COMMIT_MISSING`。両scriptとも `git rev-parse HEAD` がこのSHAと一致しなければ `AUTHORIZED_COMMIT_MISMATCH` で停止する（cleanな別commitでも実行できない。EC-ACC-27）。

`bootstrap-node.sh` も `run-entry-probes.sh` もHuman Gateを持つ。`bootstrap-node.sh` は取得の前に、この順でfail-closedに確かめる（flag・commit・scopeのどれかが不正なら、curlを呼ばず、`.phantom-private/b2-entry` も作らず、partial fileも書かない）。
1. `--authorized-actual-run` の明示
2. `--authorized-commit` が40文字の完全なcommit SHA
3. 現在のHEAD = Human-approved commit
4. `prep-policy.json` が承認済みのB2 Entry Closure scopeと**完全一致**（phase・scope・basis・allowed 6件・denied 19件が要素と順序まで一致。差が1つでも `SCOPE_MISMATCH` 等で停止）
5. tracked workspaceがclean
6. offlineのpin検証
7. private directoryの作成
8. network（SHASUMS256.txt → archive）

Node.jsのprivate manifest（`.phantom-private/b2-entry/state/node-manifest.json`）には `authorizedHarnessCommit` を記録する。

`run-entry-probes.sh` は、probeを始める前に次をfail-closedで確かめる（どれかが成り立たなければ `B2E_BLOCKED`、exit 3）。
- `--authorized-actual-run` の明示（人間のActual Host Probeの承認の後だけ付ける）
- `--authorized-commit <40文字のSHA>` と、現在のHEADがそのSHAと一致（不一致ならVMもraw Evidenceも作らない）
- authorization scope: `prep-policy.json` が承認済みのscopeと完全一致（`tools/b2-entry/lib/authorization.mjs`。subset判定ではない）
- pin: `tools/b2-entry/config/pins.json` の検証（完全な版、公式の `https://nodejs.org/dist/` だけ、名前の整合、Measured Verification DISABLED、Required limitation）と、`tools/b1/config/pins.json` のdigestが変わっていないこと
- Lima pin・guest image pin: B1のmanifest・archive・展開した `limactl`・版・imageのSHA-256を再照合
- Node.jsのasset: manifestの `VERIFIED`、公式SHASUMS256.txtとの `MATCH`、ELF64 AArch64、archiveのSHA-256の再照合。manifestの `authorizedHarnessCommit` が今回の `--authorized-commit` と一致（別commitでbootstrapしたmanifestは使わない。`bootstrap-node.sh` を同じSHAで再実行する）
- private Evidenceのdirectory: `.phantom-private/b2-entry` が0700・所有者が実行者・gitでignore
- workspaceがclean。以前のsummaryは `docs/evidence/b2-entry/history/` に同じ内容の写しが無ければ始めない
- 以前のrun: B1のledgerに未解決のVMが無いこと（読むだけ）、B2 Entryのledgerの未解決のVMの確認付きの回収（疑いがあれば始めない）、socket pathのpreflight（最長のVM名で確認）
- trialの実行: `tools/b2-entry/lib/trial-plan.mjs` のtrialごとに新しいVMを作り、設定確認・Node検証・単一trial・Evidence収集・削除確認を行う（FRESH_VM_PER_TRIAL）
- VMの設定確認（EC-ACC-26）: `tools/b2-entry/lib/lima-config-verify.mjs` がB1の `checkLimaConfig` / `CONFIG_CHECKS` を関数として呼ぶ（B1のCLIのmain-module判定に依存しない。B1 fileは変更しない）。期待する12件のkeyが重複・欠落・未知なしで揃い、全てYESのときだけ `B2E_LIMA_CONFIG_OK`。0件・11件・13件・重複・未知key・NO・VERIFY_ERROR・不正なlimactlのJSON・configの欠落・fileの欠落・checkerの例外は全て失敗。`run-entry-probes.sh` はこの1行の完全一致だけで `CONFIG_OK=YES` にする（出力が無ければNO）
- VMの削除確認（EC-ACC-25）: trialの後の削除が `DELETED` と確認できなければ（`LEFTOVER`・`VERIFY_ERROR` 等）、Evidenceへ記録して即座に停止し、次のtrialを始めない。EXITのcleanupが削除を1回再試行し、結果を `raw/<runId>/vm-delete.log.cleanup` に残す。再試行が成功してもrunは失敗のまま。残ったVMはledgerで未解決のままで、次のrunの開始時の回収が解決するまでtrialを始めない
- 実行の最後: 全trial VMのledgerの `done` の確認、HEADが今もHuman-approved commitであることの再確認の後で `run.json` を書く。`run.json` の `authorizedHarnessCommit` は `harnessCommit` と一致しなければならず、sanitizerは不一致・欠落・不正な値を拒否する。sanitized summaryにも `harnessCommit` と `authorizedHarnessCommit` の両方を出す

## 固定するもの（EC-01）
- Node.js `26.13.0`、`linux` / `arm64`、`node-v26.13.0-linux-arm64.tar.gz`、sha256 `439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791`。
- 値の出典: 公式の `https://nodejs.org/dist/v26.13.0/SHASUMS256.txt` をKiroがweb fetchで読んだもの（2026-11-04）。この値はHuman independent reviewでNode.js公式情報と一致を確認済み（`pins.json` の `source.humanIndependentVerification=true`、`humanReviewDate=2026-11-04`）。archiveはまだ取得していない。SHASUMS256.txtの署名（`.asc`）のPGP検証は `signatureVerification=NOT_PERFORMED`（今回のActual Host Probe承認の必須条件にはしない。製品化時のSupply Chain hardening候補）。状態は `PIN_PROPOSED_PENDING_HUMAN_REVIEW`。
- bootstrapは、取得の前にpinを検証し（`latest`、`lts/*`、`26`、`26.13`、`v26.13.0`、`26.x`、mirrorを拒否）、公式SHASUMS256.txtの行とpinの一致、archiveのSHA-256、archiveの中の `bin/node` の存在・SHA-256・ELF header（実行しない）を確かめる。どれかが違えば止まる。system-wideのinstallはしない。
- guestでは、archiveのSHA-256を再照合してから `/opt/b2e/node`（root所有・read-only）へ展開し、`bin/node` のSHA-256、`--version` = `v26.13.0`、`process.platform`/`process.arch` = `linux`/`arm64`、`uname -m` = `aarch64`、対象から書き込めないことを記録する。

## Evidenceの分離
| 種類 | 場所 | repositoryへ |
|---|---|---|
| Node.jsのarchive、SHASUMS256.txt、manifest、VMのledger、harnessのbundle | `.phantom-private/b2-entry/{assets,state}/` | 入れない |
| 生の記録（observation、log、Limaの出力、運用の状態） | `.phantom-private/b2-entry/raw/<runId>/` | 入れない |
| sanitized summary | `docs/evidence/b2-entry/b2-entry-summary.{json,md}` | 人間が確かめてから入れる（PREPでは無い） |
| 評価したrunの記録 | `docs/evidence/b2-entry/history/<日付>-run-<runId>-harness-<commit>/` | 入れる。書き換えない（PREPでは無い） |
| summaryの構造 | `docs/evidence/b2-entry/b2-entry-summary.schema.json` | 入れる（PREPの構造だけ） |

sanitizer（`tools/b2-entry/sanitize-evidence.mjs`）は、rawを読むだけで書き換えない。未知のfield、同じidentityの観測の重複、閉じたtoken（`[A-Z0-9_]`）でも上限つきの整数（測定のcheckだけ）でもない値、絶対path・IPv4・秘密らしい値、承認済みのpinと違うrunの情報があれば、summaryを書かずに失敗する。観測が無いものは `NOT_RUN` のままで、FAILをPASSへ直す手段は無い。合成（試験）のrawから `docs/evidence/` の下へは書けない。

## 比較の設計（EC-02）
| 方式 | 観測者 | lineage | 対象artifactとの結び付き |
|---|---|---|---|
| strace / ptrace系 | controllerが所有する `strace -f -q -y`（EC-ACC-48。`-qq` はprocessのexit recordを出さないので使わない。初回Actual Runのharness `6530a70` と初回Smokeのharness `78df438` は `-qq` だった）。unitのcgroupの外。traceはroot所有0600のfile | 追跡したprocess tree（`-f`） | 解決したpath（`-y`）→ TargetArtifactManifest、controllerによる前後のdigestの確認 |
| fanotify | Human Decision: Python 3 + ctypesで直接syscallを呼ぶlistener（root、unitの外）。`FAN_REPORT_PIDFD` を必須にし、無ければ authoritative candidate にしない（`NOT_CANDIDATE`、他の測定は行う）。python3が無ければ `NOT_RUN`。apt・`fatrace` のinstallなし | 事象の `FAN_EVENT_INFO_TYPE_PIDFD` のpidfdから、生存確認のうえでpidを解決し、そのcgroup = unitのcgroup。pidだけのfallbackはauthoritativeにしない（`UNRESOLVED`） | dev:inoと、event fdから読んだ内容のSHA-256 |
| inotify（補助だけ） | Python 3 + ctypesのlistener | なし（process identityが無い） | 相対path。authoritativeにしない |

fixture: positive（子processがartifactをrequire）、self_claim、fake_trace、mock_artifact、unrelated_process（controllerと別のunitが読む）、path_shadow（追加: user + mount namespaceで偽のfileをartifactのpathへbind mount）、失敗の注入（tracerが無い、開始の失敗、traceの切り詰め、listenerのkill、不正な行）、observer effect（tracerなし3回・あり3回で、exit status、stdout・stderr・結果fileのdigestを比べる）。結果は `ENGAGED_TRUE` / `ENGAGED_FALSE` / `EXTRACTOR_FAILED` / `NOT_RUN` / `VERIFY_ERROR` で、失敗をtrue / falseにしない。方式ごとの比較の欄と `CANDIDATE` / `NOT_CANDIDATE` / `SUPPLEMENTAL_ONLY` / `NOT_RUN` は人間のreviewの材料で、採用ではない。

## 測定の設計（EC-03）
`tools/b2-entry/config/resource-plan.json` に、測定点（範囲）、繰り返し、workloadの上限、決定規則（案）を置く。B1のprobeの値は既定値として使わない。候補の値は測定からだけ導き、測定が無ければ `null`（`NOT_MEASURED`）。資源ごとに `observedBehavior`、`candidateSafeDefault`、`candidateHardMaximum`、`candidateUserConfigurableRange`、`reason`、`tradeOff`、`failureMode` を分ける。上限の超過は、controllerが観測した事象（`memory.events` の oom_kill、`pids.events` の max、tmpfsの空きが0、captureの切り詰め、controllerのwatchdogのtimeout）だけから `interrupted`（`RESOURCE_LIMIT` + resourceKind、または `TIMEOUT`、Task Aでは `run_interrupted`）にし、`behavioral_mismatch` にしない。対象が自分で返した終了code・文言は原因にしない（`selfexit` fixture）。

## 限界
- PREPの試験は全て合成で、実測ではない。actual probeは人間の承認の後に利用者が実行する。
- probeの配置: FRESH_VM_PER_TRIAL。empirical trialごと（observer baselineの各反復、observer tracerの各反復、各fixture、各failure injection、各resource run）に新しい使い捨てVMを1つ作り、setup・Node検証・単一trial・Evidence収集・cleanup・VM削除確認だけを行う。1 VMで複数のempirical trialを実行しない。observer effectの判定は、各反復が別VMのため、guestではなくsanitizerがtuple（rc・stdout・stderr・結果のdigest）を比べて行う。全trialのVM削除が確認できなければrunは成功にしない。adversarialなfixtureの残した状態は、controllerの観測者の記録を変えられない（記録はunitから見えないroot所有のfile）。
- path_shadow: 対象が unprivileged user namespace を作れる場合だけ攻撃を実行できる。作れない環境では `pathShadowEvaluation=ATTACK_PRECONDITION_BLOCKED`・`pathShadowResistance=NOT_MEASURED`（`PATH_SHADOW_RESISTANCE_NOT_MEASURED`）として残し、「tracerがpath shadowingに耐性あり」とは扱わない。`target_forgery_resistance` も、この未測定を完全なYESへ吸収せず `YES_WITH_LIMITATION` とし、methodは `CANDIDATE_WITH_LIMITATION`（完全な証明とは区別）。自動で最終methodは選ばない。
- fanotifyのlineageは `FAN_REPORT_PIDFD` のpidfd（生存確認つき）から解決したpidのcgroupで判定する。pidfd取得不能・PIDFD info欠落・kernel非対応・process終了は `UNRESOLVED` / `PIDFD_NOT_AVAILABLE` でfail closedし、pidだけのfallbackをauthoritativeにしない。`FAN_REPORT_PIDFD` が使えないguestでは fanotify authoritative candidate = NO。
- Required limitation: `outer_host_loopback_block_not_available_on_lima_2_2_1`（B1から変えない）。
- B1 latent portability defect（今回修正しない）: `tools/b1/lib/lima-config-check.mjs` のmain-module判定にも、B2 Entryで見つかったrealpath問題（`/var`→`/private/var` のsymlink下でCLIがfail-openになりうる）が残る。分類 `B1_LATENT_PORTABILITY_DEFECT_DISCOVERED` / `B1_ACCEPTANCE_IMPACT = NOT_ESTABLISHED`。B1 codeは変更禁止のためfollow-upとして記録する（design.md §16.4、tasks.md §2B）。
