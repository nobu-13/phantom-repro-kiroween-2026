# B2E.11 Human Decision Record（EC-HUMAN-GATE）

- Date: 2026-11-05
- Human Decision: `B2E11_CONDITIONALLY_APPROVED`（改訂: `B2E11_APPROVED_WITH_AMENDMENT`、reviewed `ac2948a`。OI-04を下の §0 のとおり訂正）
- Reviewed commit: `1aebd01777a9fcd4e4b30e079c5ec0a27c1c72d9`
- Evidence basis: 94-VM Full Actual Host Probe（runId `b2e-20261105T025842Z-84267`、harness `c46051b0f80a22567c917fcb124e01527c2d7554`、Human Gate `SANITIZED_EVIDENCE_ACCEPTED_WITH_LIMITATIONS`）
  - history copy: `docs/evidence/b2-entry/history/2026-11-05-run-b2e-20261105T025842Z-84267-harness-c46051b/`（`b2-entry-summary.json` SHA256 `8a35f0796e824192c9cafc09caa2106cfa69ff252ad89f218001d47395fab09d`、`b2-entry-summary.md` SHA256 `448696dcd973026b95e6c60b62e365f786ef4ed3242b1a92c8ddf270de0fba93`）
- この記録は測定Evidenceを変更しない。測定JSONの `decisionState = HUMAN_REVIEW_REQUIRED`・`selectedMethod = null`・全資源 `adopted = false` はそのまま残る。以下はその測定に対する人間の判断と、B2 Product Implementationへ渡す設計方針である。
- 状態の区別: **EC-02は選定済み（DECIDED）**。**EC-03は初期設計基準の記録だけで、製品の既定値は未採用（NOT_ADOPTED）**。B2 Product Implementationの承認は別のHuman Gateで判断する（`prep-policy.json` は変更しない）。

## 0. Amendment（`B2E11_APPROVED_WITH_AMENDMENT`、reviewed commit `ac2948a3d913eb6d27e2993bd39c7fb5ad456182`）
- 訂正: この記録の初版はOI-04を「製品で試行ごとにVMを作るか」という未決事項にしていた。これは誤り。`FRESH_VM_PER_TRIAL` はB1 Final Human Gate（2026-11-04、design.md §3.1・§4.4、TB-ACC-03 primary = FAIL / fallback = PASS）で採用済みの**確定した設計制約**である。
- 決定: `FRESH_VM_PER_TRIAL` を維持する。VMの再利用は選択肢に含めない。VMの作成・削除のoverheadは未測定（`NOT_MEASURED`）として扱い、scenario / run予算への反映の方法を設計する（`b2-p0-design-closure.md` §4）。
- B1の決定を覆すには、別のHuman Gateと新しい実測Evidenceが必要。
- 以下の本文のOI-04の記述は、この訂正で置き換える（初版の文は経緯として残す）。

## 1. EC-01 Node Runtime = DECIDED

| 項目 | 決定 |
|---|---|
| runtime | Node.js `26.13.0`、Linux、arm64（ELF64 AArch64） |
| archive | `node-v26.13.0-linux-arm64.tar.gz`、SHA-256 `439e9c438acdf6a6ffe47418da709153d66c4bed812e30a473faacb107dd2791` |
| 実測 | `VERIFIED_IN_GUEST`（94 / 94 trial VM） |
| pin | `tools/b2-entry/config/pins.json` を変更しない |
| 残る課題 | SHASUMS256.txt の PGP signature verification = `NOT_PERFORMED`。製品化の前のSupply Chain検証の課題として追跡する（B2E.11 open item OI-01） |

## 2. EC-02 Engagement Method = DECIDED（Primary: `strace -f`）

### 2.1 決定
- Primary method: `strace -f`（controller所有、unitのcgroupの外、traceはroot所有0600のfile。実測した呼び出しは `strace -f -q -y -e trace=open,openat,openat2,creat,execve,execveat -e signal=none -o <file> --`）。
- fanotify（Python 3 + ctypes、`FAN_REPORT_PIDFD` 必須）: 比較と将来の代替候補として保持する。v1のPrimaryには採用しない。
- inotify: `SUPPLEMENTAL_ONLY`（process identityが無いので、authoritativeにしない）。
- 自動のfallback（straceが使えないときにfanotify / inotifyへ切り替える等）は禁止。成功条件の緩和も禁止。

### 2.2 選定の根拠（94-VM Full Probeの実測。summaryの値をそのまま引用）

| 観点 | strace | fanotify | inotify |
|---|---|---|---|
| Process Lineage | `TRACED`（`-f` のprocess tree） | `PIDFD` | なし |
| Exact Path Attribution | `YES`（`-y` で解決したpath） | `NO` | `NO` |
| Artifact Binding | `PATH_TO_MANIFEST_WITH_CONTROLLER_DIGEST_CHECK` | `CONTENT_DIGEST_PER_EVENT` | path → manifest |
| Negative fixtures（self_claim・fake_trace・mock_artifact・unrelated_process） | 全て `ENGAGED_FALSE` | 全て `ENGAGED_FALSE` | unrelated_process `EXTRACTOR_FAILED` |
| positive | `ENGAGED_TRUE` | `ENGAGED_TRUE` | `EXTRACTOR_FAILED` |
| Failure injection | start_failure・trace_truncated・trace_malformed = `EXTRACTOR_FAILED`（`FAIL_CLOSED_CONFIRMED`） | start_failure・listener_killed・trace_malformed = `EXTRACTOR_FAILED`（`FAIL_CLOSED_CONFIRMED`） | 対象外 |
| Observer Effect | `NONE_OBSERVED`（baseline deterministic YES） | `NONE_OBSERVED` | `NONE_OBSERVED` |
| medianObserverOverheadMs | 159 | 0 | 0 |
| 必要な権限 | `ROOT_PTRACE`（ptrace_scope `S1` で動作） | `ROOT_CAP_SYS_ADMIN` | `ROOT_OR_READ` |
| 結果 | `CANDIDATE_WITH_LIMITATION` | `CANDIDATE_WITH_LIMITATION` | `SUPPLEMENTAL_ONLY` |

straceを選ぶ理由: fanotifyと同じく否定の対照と失敗の注入を全て満たし、そのうえでstraceだけが正確なpathを出す（`exact_path_attribution = YES`）。process lineageは追跡したprocess treeそのもので、pidfdの生存確認に依存しない。fanotifyのobserver overheadの方が小さい点は、v1では正確なpathの帰属より優先しない。

### 2.3 fail-closedの条件（製品で弱めない）
次のどれでも `ENGAGED_TRUE` / `ENGAGED_FALSE` にせず、`EXTRACTOR_FAILED`（tracerが無い場合は `NOT_RUN`）とする。どれも成功の根拠にしない。
- tracerの開始の失敗（実測: `start_failure` → `EXTRACTOR_FAILED`）
- 不完全なtrace: rootと全てのtraceしたprocessのexit recordが無い（EC-ACC-47・48。`-qq` を禁止し `-q` を使う）
- 未解決の `<unfinished ...>`、対応の無い resumed、不正なrecord（EC-ACC-44・47。実測: `trace_truncated`・`trace_malformed` → `EXTRACTOR_FAILED`）
- lineageが分からない（traceの外のprocess）
- artifact bindingが分からない（manifestに無いpath、controllerの前後のdigestの不一致）
- targetの実行が完了していない（`target_execution != COMPLETED`、positiveではchildの `CHILD_EXIT_0` も必要）
- 診断の値（`child_*`、`target_workdir_access`）は成功の根拠にしない

### 2.4 制約として残すもの
- Path Shadow Resistance = `NOT_MEASURED`（3方式とも `ATTACK_PRECONDITION_BLOCKED`。guestでunprivileged user namespaceが `DENIED`）。耐性の証明に数えない。`target_forgery_resistance` は `YES_WITH_LIMITATION`。
- RC-10（strace MALFORMED）/ RC-11（fanotify unrelated_process UNRESOLVED）= `NOT_PROVEN`。
- H-A1（positive childのcwd仮説）= `NOT_PROVEN`。EC-ACC-51は予防の修正で、原因の証明ではない。
- `tracer_unavailable` の注入は `NOT_RUN`（tracerが無ければ結果を出さない設計どおり。成功ではない）。

### 2.5 methodId（Task A契約との照合）
- 案: `node-external-file-access-trace/v1`（design.md §6.3 の案。意味: v1 = 上記のstrace -f の観測と §2.3 のfail-closed条件）。
- Task A契約との照合（読むだけ。Task Aは変更しない）:
  - `RuntimeProfile.capabilities.engagementObservation.methodId`（optional。`available = true` なら必須、`false` なら禁止）と `ReproContract.engagementObservations[].methodId`（必須）は、どちらも `identifier`（`packages/verifier-core/src/validation/schema.ts`: 空でない・well-formed・制御文字なしの文字列。それ以上の構文は無い）で検査される。`/` を含む案はこの検査を通る。
  - Task Aのgateは、engagementが必要なとき `engagementObservation.available` だけを確かめる（`s5-support.ts`）。2つの `methodId` が同じ値かは、Task Aでは検査していない。
- 互換性・migration: Task Aのschema・理由コードの変更は**不要**、既存のartifactのmigrationも**不要**（製品のRuntimeProfile・ReproContractはまだ無く、Task Aの試験のfixtureは `method-synthetic` で独立）。
- B2への申し送り: B2のproducer（RuntimeProfileとReproContractの両方）が同じ `methodId` を出すことを、B2の側で検査する必要がある（Task Aが強制しないため）。方式や観測の意味を変えるときは同じ値を使い回さず、新しい版（`/v2` など）にする。
- 最終の名前はB2 Product ImplementationのHuman Gateで確定する（OI-02）。

## 3. EC-03 Resource Policy = 初期設計基準（NOT_ADOPTED）

### 3.1 記録する候補（94-VM Full Probe。製品の既定値として自動で採用しない）

| resource | safe default（候補） | hard maximum（候補） | user range（候補） | 実測の範囲 |
|---|---|---|---|---|
| memory | 128 MiB | 512 MiB | [64, 512] MiB | 64・128・256・512 MiBでabove = OOM、below = 完了。baseline peak 23.4 MiB |
| pids | 64 | 128 | [16, 128] | 16・32・64・128でpids.max event。baseline peak 9 |
| CPU | 100 % | 100 % | [25, 100] % | 10・25・50・100 %（各2回）。VMは2 vCPU、controllerに1 vCPUを残す |
| disk（tmpfs） | 64 MiB | 256 MiB | [16, 256] MiB | 16・64・256 MiBでENOSPC（memory limit 1024 MiBの下で測定） |
| stdout | 1 MiB | 8 MiB | [64 KiB, 8 MiB] | 64 KiB・1 MiB・8 MiBで切り詰め |
| stderr | 1 MiB | 8 MiB | [64 KiB, 8 MiB] | 同上 |
| wall | 5 s | 未決定（`NOT_MEASURABLE_IN_ENTRY_CLOSURE`） | 未決定（`NOT_MEASURED`） | 2・5 sで強制終了（実測 2115 ms・5116 ms） |
| grace | 1 s | 2 s | [1, 2] s | 1・2・5 s × 遅延0・500・1500・4000 ms |

### 3.2 実測の条件と、まだ測っていない条件
- 各資源は**単独で**測った。他の資源は測定用の値（memory 1024 MiB、pids 256、CPU 100 %、tmpfs 256 MiB、capture 8 MiB、wall 30 s）のまま。候補の値を全て同時にかけた組み合わせは測っていない（`NOT_MEASURED`）。
- workloadは全て合成のfixture。実際のprojectのtest（`npm test` 等）の時間・memory・pidsは測っていない。
- wallの強制は2 sと5 sでしか測っていない。仕組み（watchdog → TERM → grace → `cgroup.kill`）は時間の長さに依存しないが、長い時間での精度は未測定。
- graceの5 sでは遅延4000 msも `GRACEFUL` で、KILLEDのrunが無い。RC-04の規則（KILLEDが1件以上必要）により、hard maximumの候補は2 s。
- CPUの中央値は2回の測定から。P2-1のCorrigendum（§5.1）を参照。

### 3.3 Memoryとtmpfsの競合（設計上の注意。新しい測定はしていない）
- tmpfsのpageはunitのmemory cgroupに課金される（`resource-plan.json` の決定規則に明記。実測: `disk_s256_above` のmemory peak 294,113,280 bytes、memory limit 1024 MiBの下）。
- inner unit scriptは同じ大きさのtmpfsを `/tmp`・`/var/tmp`・`/dev/shm`・`/run/b1u` の4か所に置く（`tools/b2-entry/guest/entry-guest.sh` の `B2E_INNER_TEMPLATE`）。書き込める合計は1か所の大きさの4倍になりうるが、実際の上限はmemory cgroupで決まる。
- 候補の既定値の組み合わせ（memory 128 MiB、disk 64 MiB）では、64 MiBを書くとmemoryの残りは約64 MiB（baseline peak 23.4 MiBを引くと約40 MiB）になる。disk 256 MiB（候補のhard maximum）をmemory 128 MiBと組み合わせると、ENOSPCの前にOOMになり、`RESOURCE_LIMIT(memory)` に分類される（理由の取り違え）。この組み合わせは未測定で、仕組みからの推定である。
- 推奨: 製品の規則に「memory limit ≥ (tmpfsの合計の上限) + 作業memory」を入れるか、tmpfsを1か所に絞る。どちらにするかは製品の設計で決める（OI-05）。

### 3.4 Wall: Hard Maximum・User Range・Scenario / Run全体の予算の比較

| 選択肢 | 中身 | 実測で支えられる部分 | Human Policy Decisionが必要な部分 | 利点 | 危険 |
|---|---|---|---|---|---|
| W-A | 試行のwallを5 sに固定。hard maximumとuser rangeは決めず、利用者による変更は製品で拒否 | 5 sの強制（実測 5116 ms） | 無し | 測った範囲から出ない | 実際のprojectのtestは5 sでほとんど終わらず、`TIMEOUT` が多発する（推定） |
| W-B | 試行のwallの既定値5 s、hard maximumを方針で置く（例: 60 / 120 / 300 s）、user range = [5 s, hard maximum] | 強制の仕組み（2・5 s） | hard maximumの値、長い時間での強制の精度を製品で確かめる計画 | 実利用に合わせられる | 長い時間の強制は未測定。値は測定ではなく方針 |
| W-C | W-Bに、scenario全体とrun全体の予算を加える。run予算 ≥ cell数（R0・R1・P0・P1 = 4）× 試行数（Task Aの最小 3）× scenario数 ×（wall + grace + 1 trialあたりのVMのoverhead） | 試行の強制のみ | 予算の値、VMのoverheadの扱い、予算超過時の扱い（`TIMEOUT` → `interrupted`） | 全体の時間が有界になる | VMのoverheadは測った値ではない（下の注） |

- 推奨: **W-C**。ただし値は全て `HUMAN_POLICY_DECISION` として、測定値と区別して記録する。試行のwallの既定値は5 s（候補）、hard maximumは方針で決め、製品の最初の段階で長い時間（hard maximumまで）の強制を実測で確かめる（OI-03）。
- VMの起動の負荷: このphaseではVMごとの時間を測る試行は無い（raw Evidenceは読まない）。参考として、10-VM Smokeのprivateなfileの更新時刻（ls で見える情報だけ）からは、1 trial VMあたり約2分台（作成・Node検証・試行・削除）と読める。これは測定値ではない（`NOT_MEASURED`）。FRESH_VM_PER_TRIALを製品でも使うなら、VMのoverheadはwall（秒の単位）より1桁以上大きく、run予算の主な部分になりうる。製品で試行ごとにVMを作るかは、未決の設計事項（OI-04）。**→ §0で訂正: FRESH_VM_PER_TRIALは確定した制約。OI-04は「VMのoverheadの計測と予算への反映の設計」。**

### 3.5 実利用の観点の評価（推定。新しい測定はしていない）
- 性能: CPU 100 %（1 vCPU）は、2 vCPUのVMでcontrollerに1 vCPUを残す前提。25 %ではfixed workが約7.5倍遅い（Corrigendumの中央値で 3513 ms / 471 ms）。
- 安全性: 全ての上限の超過はcontrollerの観測からだけ `interrupted` にし、`behavioral_mismatch` にしない（実測で `selfReportedLimitNotInferred = YES`、`behavioralMismatchProduced = NO`）。
- VMの起動の負荷: §3.4の注のとおり、未測定。
- Memoryとtmpfsの競合: §3.3。

### 3.6 B2 Product Implementationの前に決めること（EC-03の未決事項）
- OI-03 wallのhard maximum・user range・scenario / run予算の値（W-C推奨、値はHuman Policy Decision）
- OI-04（§0で訂正）FRESH_VM_PER_TRIALを維持し、VMのoverheadを計測して scenario / run予算へ反映する方法の設計（初版の「製品で試行ごとにVMを作るか」は誤り）
- OI-05 memoryとtmpfsの組み合わせの規則（§3.3）
- OI-06 候補の値を全て同時にかけた組み合わせでの確認（製品の最初の段階で実測する）
- 候補の値のどれも、製品の既定値として自動では採用しない。

## 4. P2 follow-up

### 4.1 P2-1 CPU medianの統計の意味（修正済み）
- 欠陥: `tools/b2-entry/lib/resource.mjs` の `median` が、偶数件で下側の中央の値（`s[floor((n − 1) / 2)]`）を返していた。CPUの各quotaは2回なので、常に小さい方の値を使っていた。
- 修正: 通常の中央値（偶数件 = 中央の2つの値の平均。空はundefined、有限でない値は除く）。試験: 2件・3件・4件・空・有限でない値（`tools/b2-entry/test/smoke-root-cause.test.mjs` の `B2E.11 P2-1`）。
- 過去の測定JSONは書き換えない（history copyのSHA-256は変わらない）。

### 4.2 Corrigendum（94-VM Full Probe、CPU。保存したrunsから、修正後の `deriveCandidates` で再計算）

| quota | 実測（ms） | 保存した値（下側の中央の値） | 訂正後の中央値 |
|---|---|---|---|
| 10 % | 10686・10369 | 10369 | 10527.5 |
| 25 % | 3851・3175 | 3175 | 3513 |
| 50 % | 1208・1693 | 1208 | 1450.5 |
| 100 % | 500・442 | 442 | 471 |

- 候補は変わらない: safe default 100 %（50 %の 1450.5 ms > 2 × 471 = 942 ms）、hard maximum 100 %、user range [25, 100]（25 %の 3513 ms ≤ 8 × 471 = 3768 ms、throttlingあり）。
- 余裕: 25 %の判定の余裕は 255 ms（約7 %）で、保存した値（3175 ≤ 3536、余裕 361 ms）より小さい。測定2回の候補であることを含め、製品の段階で再確認する（OI-06）。
- 他の資源は中央値を使わないので影響しない。observer effectの `medianObserverOverheadMs`（`sanitize-evidence.mjs` の別の `median`）は3回の測定で、3件とも有効なら影響しない。sanitizerの側にも同じ下側の中央の値の実装が残っている（今回の範囲外として変更していない。OI-07）。

### 4.3 P2-2 Grace KILLEDの `targetStarted = YES` と `targetExecution = SETUP_FAILED`
- 事実（測定は変更しない）: KILLEDの3件（`grace_g1_d1500`・`grace_g1_d4000`・`grace_g2_d4000`）は、`targetStarted = YES`・`setupResult = TARGET_NOT_RETURNED`・`targetExecution = SETUP_FAILED`・`validity = VALID_GRACE_KILLED`。
- 仕組み: `cgroup.kill` はunitのcgroupの全processを終わらせ、post recordを書くrootのinner scriptも終わる（EC-ACC-49）。post recordは `PRE_EXEC` で止まる。`PRE_EXEC` があるので `targetStarted = YES`。`b2e_exec_eval`（`entry-guest.sh`）は `SETUP_COMPLETE` 以外を全て `SETUP_FAILED` にするので、`TARGET_NOT_RETURNED` も `SETUP_FAILED` になる。
- 意味: このrunの `SETUP_FAILED` は「setupの失敗」ではなく、「targetが戻った記録が無い（killで失われた）」という診断の名前である。setupは `PRE_EXEC` まで完了し、targetは起動した。validityはgraceの事実（`classifyGrace = KILLED`）と EC-ACC-49 の専用の分類で決まり、`targetExecution` には依存しない。
- 今回は変更しない。製品のextractorでは、`TARGET_NOT_RETURNED` を `SETUP_FAILED` と別の名前で扱うかを決める（OI-08）。

### 4.4 P2-3 2026-11-05 Full Evidenceの固定SHA-256検査
- `smoke-root-cause.test.mjs` の `B2E.11 P2-3` で、history copyのJSON（`8a35f079…`）とMarkdown（`448696dc…`）を固定のSHA-256で確かめる。runId・harness・`authorizedHarnessCommit`・`measuredVerification`・`b2ProductImplementation`・`selectedMethod = null` も確かめる。
- 初回Actual Evidence（`fe9b23a0…`・`6c479cdb…`・`human-review.md` `bf26a872…`）の固定の検査も同じ試験と既存の試験で維持する。

## 5. Open items（B2 Product ImplementationのHuman Gateの前に）

| ID | 内容 | 種類 |
|---|---|---|
| OI-01 | SHASUMS256.txtのPGP signature verification（`NOT_PERFORMED`） | Supply Chain |
| OI-02 | methodIdの最終の名前（案 `node-external-file-access-trace/v1`）と、B2での2つのmethodIdの一致の検査 | EC-02 |
| OI-03 | wallのhard maximum・user range・scenario / run予算（W-C推奨） | EC-03 Human Policy |
| OI-04 | （§0で訂正）FRESH_VM_PER_TRIALの維持とVMのoverheadの計測・予算への反映の設計。初版の「製品で試行ごとにVMを作るか」は誤り | 設計（B1の制約は確定） |
| OI-05 | memoryとtmpfsの組み合わせの規則 | EC-03 |
| OI-06 | 候補の値を全て同時にかけた組み合わせと、実際のworkloadでの確認 | EC-03 |
| OI-07 | `sanitize-evidence.mjs` の下側の中央の値（observer overhead） | harness follow-up |
| OI-08 | Grace KILLEDの `TARGET_NOT_RETURNED` を製品で `SETUP_FAILED` と区別するか | 製品の診断 |

## 6. 変えないもの
- 測定Evidence（初回Actual、94-VM Full、4回のprivate Smoke、raw）、`.kiroignore`、Task Aの契約、B1のIsolation、製品の安全境界、`prep-policy.json`。
- Measured Verification = `DISABLED`。B2 Product Implementation = `NOT_AUTHORIZED`（別のHuman Gate）。Runner Agent・製品のEngagement Extractorは実装しない。
