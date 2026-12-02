# B2-P0 Product Implementation Design Closure

- Date: 2026-11-05
- Human Decision: `B2E11_APPROVED_WITH_AMENDMENT`（reviewed commit `ac2948a3d913eb6d27e2993bd39c7fb5ad456182`）
- 追記（2026-11-05、B2-P1b＋P1d、Human Decision `B2_P1A_ACCEPTED`＋`B2_P1BD_OFFLINE_IMPLEMENTATION_AUTHORIZED`、Authorization `TASK_B_B2_P1BD_OFFLINE_ONLY`）: B2-P1aの実装（`a122a48`）とFinal Audit Fixes（`dc35f25`）を §2.3・§3.2.3・§5.3 に反映し、HD-B2P-17を §7.1の表を変えずに解消した（§11・§12）。区別: **実装済み**（合成・オフラインの試験でPASS）／**未実測**（実VM・実archive・guest内の実行）／**未承認**（B2-P1c以降）。
- 追記（2026-11-05、B2 Real Execution Readiness、Human Decision `B2_P1C_OFFLINE_ACCEPTED_WITH_CONDITIONS`＋`B2_REAL_EXECUTION_READINESS_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_REAL_READINESS_CODE_ONLY`）: 実transportのcode（process adapterは注入、srcに実装なし）、private ledgerとControllerのsession、Human-gatedの実行の入口（常にREFUSED）、1-VM Smokeの計画（`b2-real-smoke-1vm-plan.md`、全て `NOT_RUN`）を §12 に反映した。
- 追記（2026-11-05、B2-P1c、Human Decision `B2_P1BD_OFFLINE_ACCEPTED_WITH_CONDITIONS`＋`HD_B2P_17_APPROVED`＋`B2_P1C_OFFLINE_IMPLEMENTATION_AUTHORIZED`、Authorization `TASK_B_B2_P1C_OFFLINE_BACKEND_ONLY`）: Runtime Pinの信頼境界（製品の入口は承認済みのpinに固定）、製品のledger store（private data directory、P1cでは試験用の一時directoryだけを開く）、Lima backend（偽のtransportだけ。limactlは実行しない）を §11・§12 に反映した。
- Final Amendment: `B2_P0_ACCEPTED_WITH_AMENDMENTS`（reviewed commit `add7cab242d95d2f2cac7ef3988afcf1d420cd50`、Authorization `B2_P1_AUTHORIZATION_PREP_ONLY`）。Remote Independent Auditの指摘で §3.2・§4.2・§5.3・§10・§11・§12 を局所修正した。HD-B2P-02・04・08 = APPROVED、HD-B2P-14 = 未承認（B2-P1の承認案は `b2-p1-authorization-proposal.md`）。
- Authorization: `B2_P0_DESIGN_ONLY`。この文書は設計だけを決める。B2の製品code・Runner Agent・Engagement Extractorは実装しない。VM・Network・Smoke・Fullは実行しない。
- B2 Product Implementation: `NOT_AUTHORIZED`（次の独立したHuman Gateまで）。Measured Verification: `DISABLED`。`prep-policy.json` は変更しない。
- 入力: design.md（§3.1・§4.4・§6・§7.2・§9.3・§9.4・§10・§15・§16.4・§16.5）、requirements.md（TB-REQ-01〜25、TB-ACC-01〜32）、`b2e-11-human-decision-record.md`（OI-01〜08、§0 Amendment）、94-VM Full Probeのtracked summary（`docs/evidence/b2-entry/history/2026-11-05-run-b2e-20261105T025842Z-84267-harness-c46051b/`）。raw Evidenceは読まない。
- 記号: **DECIDED** = 既に人間が決めた制約。**RECOMMENDED** = この文書の推奨（Human Decisionで確定する）。**HD-B2P-nn** = Human Decisionが要る項目（§11）。**B2P-ACC-nn** = Work Packageの受入（§10。TB-ACC-nnを置き換えず、対応を示す）。

## 0. 前提として変えないもの（DECIDED）
- Trial Model = `FRESH_VM_PER_TRIAL`（B1 Final Human Gate、design.md §3.1・§4.4）。VMの再利用は選択肢に含めない（§4、B2E.11 §0 Amendment）。
- Isolation backend = Lima＋VZ（`APPROVED_WITH_LIMITATIONS`、Required limitation `outer_host_loopback_block_not_available_on_lima_2_2_1`）。B1のfileは変更しない。
- Task Aの契約（schema・理由コード・`EXECUTION_STATUSES`・gate）は変更しない。Task Bの固有の情報は私的なExecutionEvidence（design.md §9.4）に置く。
- EC-01 Node.js 26.13.0 linux-arm64、SHA-256 `439e9c43…2791`。EC-02 Primary `strace -f`（`-f -q -y`）。EC-03の候補は初期設計基準だけ（NOT_ADOPTED）。
- 上限の超過は実行の失敗（`interrupted`）で、`behavioral_mismatch` にしない（TB-REQ-17、OQ-B-05）。

## 1. OI-01 Node.js Supply Chain Verificationの製品化の条件

### 1.1 現状
- pinはSHA-256（公式SHASUMS256.txtの行をKiroがweb fetchで読み、人間が独立に確かめた値）。bootstrapは取得したSHASUMS256.txtの行・archiveのSHA-256・`bin/node` のELF headerを照合する。SHASUMS256.txtのPGP署名は `NOT_PERFORMED`。

### 1.2 選択肢
| 案 | 内容 | 利点 | 反対意見・危険 |
|---|---|---|---|
| S-A | pinしたSHA-256だけ（現状） | 依存が増えない。pinが変わらない限り同じbyteしか通らない | pinを最初に決めた時点の取得経路を信頼している。版の更新のたびに同じ手作業が要る |
| S-B | S-A＋`SHASUMS256.txt.sig`（またはclearsigned `SHASUMS256.txt.asc`）のPGP署名を、pinした公開鍵のfingerprintの許可listで検証 | Node.jsの公式の署名の連鎖で取得経路を検証できる | gpgがhostに要る（macOSには標準で無い。依存の導入は人間の判断）。鍵の追加・失効の追跡が要る |
| S-C | S-Bに加え、署名の検証をpinの更新時だけ行い、通常の実行はS-A | 実行時の依存が増えない | 実行時には署名を見ない（pinの更新の手順に依存） |

### 1.3 推奨（RECOMMENDED）と製品化の条件
- **S-C**: 製品の実行時はpinしたSHA-256の照合（S-A、fail-closed）。pinを作る・更新する手順でだけPGP署名を検証する（S-B）。製品化の条件:
  1. 鍵の許可listは、Node.jsの公式のrelease keysの一覧（`https://github.com/nodejs/node#release-keys`）から、人間が独立に確かめたfingerprintだけ。repositoryにはfingerprintと出典と確認日を置く。鍵の取得はpinの更新の手順の中でだけ行う。
  2. 署名・SHASUMS256.txt・archiveの3つがそろって通ったときだけpinを更新する。
  3. 検証の記録（どの鍵で、いつ、誰が）をpinと一緒に保存する。
- fail-closedの条件: 署名fileが無い、鍵が許可listに無い、署名が正しくない、鍵が失効・期限切れ、SHASUMS256.txtにarchiveの行が無い・複数ある、archiveのSHA-256が不一致、ELFがAArch64でない、guestの版・archが不一致 → pinを更新しない・実行しない。fallbackは無い。
- 未実測: 署名の検証の手順はまだ一度も実行していない（`NOT_RUN`）。gpgの導入は依存の導入なので、Kiroは自動で行わない（HD-B2P-01）。
- Task A: 影響なし（RuntimeProfileの `runtime.version` は `26.13.0` のまま）。

## 2. OI-02 Engagement methodIdの確定と一致検査

### 2.1 Task A契約の事実（読んだだけ）
- `RuntimeProfile.capabilities.engagementObservation.methodId`: optional。`available = true` なら必須、`false` なら禁止（`validation/artifacts.ts`）。
- `ReproContract.engagementObservations[].methodId`: 必須（`validation/repro-contract.ts`）。
- どちらも `identifier`（空でない・well-formed・制御文字なし。`validation/schema.ts`）。
- gate（`gates/s5-support.ts`）は、requiredなengagementがあるとき `engagementObservation.available` だけを確かめる。2つのmethodIdの一致は検査しない。RunRecordの `engagement[]` は `engagementId`・`extractionStatus`・`provenanceAssurance`・`value` で、methodIdを持たない。

### 2.2 methodIdの選択肢
| 案 | 名前 | 利点 | 反対意見 |
|---|---|---|---|
| M-1 | `node-external-file-access-trace/v1` | design.md §6.3の案。観測の意味（外部の観測者によるfile accessのtrace）を表し、方式の名前に縛られない | 方式（strace）が名前から分からない。方式を変えたときに版を上げる規則を守る必要がある |
| M-2 | `strace-f-file-access/v1` | 方式が明確 | Task Aへ漏れる名前が実装の詳細に依存する。fanotifyへ替えると意味の同じ観測でも名前が変わる |

- **HD-B2P-02 = APPROVED: M-1 `node-external-file-access-trace/v1`**。規則: `/v1` = `strace -f -q -y`、traceしたsyscallの集合（open・openat・openat2・creat・execve・execveat）、B2E.11 §2.3のfail-closedの条件、artifact bindingの方法（解決したpath → TargetArtifactManifest＋controllerの前後のdigest）。このどれかを変えるときは同じ値を使い回さず `/v2` にする。fanotifyを将来使うなら別の版（または別の名前）で、自動のfallbackにしない。

### 2.3 一致検査の設計（Task Aを変えない）
- 検査する場所: Runner Controllerのpreflight（VMを作る前）。Task Aの検証関数（`validateRuntimeProfile`・`validateReproContract`）を先に通し、次を確かめる:
  1. RuntimeProfileの `engagementObservation.available = true` かつ `methodId = M`（Runnerが実装した唯一の値）。
  2. ReproContractの全ての `engagementObservations[].methodId` が `M` と一致する（requiredでないものも含める。知らないmethodIdを黙って無視しない）。
  3. requiredなengagementがあるのにRuntimeProfileが `available = false` なら、Task AのS5が `unsupported` にする（Task Aの既存の動作）。Runnerも実行しない。
- fail-closed: 不一致・空・未知のmethodId → run全体のAdmissionの拒否（§3.2.3）。全セルを実行せず、VMを作らず、**RunRecordを作らない**。Private AdmissionDecisionに `ADMISSION_REJECTED`（閉じた理由 `ENGAGEMENT_METHOD_MISMATCH`）を記録する（B2-P1a Authorization Migrationの設計修正）。
- 実装（B2-P1a、Final Audit Fixes `dc35f25`）: 原因を混同しない閉じた分類にする。Task Aの `validateRuntimeProfile` / `validateReproContract` のどちらかが失敗 → `ARTIFACT_VALIDATION_FAILED`（methodIdは比べない。両方の失敗は1つの理由の下に2つのrule）。両方が通った後の不一致だけ → `ENGAGEMENT_METHOD_MISMATCH`。2つの理由は同時に出ない。診断は `preflightRules`（`runtime_profile_failed_task_a_validation`・`repro_contract_failed_task_a_validation` または `runtime_profile_engagement_unavailable`・`runtime_profile_method_mismatch`・`contract_engagement_method_mismatch`）で、AdmissionDecisionには入れない。どちらもrun全体のAdmissionの拒否で、RunRecordを作らず、VMを作らない。
- 反対意見: Runnerの側の検査はTask Aから見えない（Verifierが独立に強制しない）。対案はTask Aに一致検査を加えること（Task Aの変更・Task Aの版の更新・別のHuman Gateが要る）。v1ではRunnerの側の検査を採用し、Task Aへの追加は将来の候補にする（HD-B2P-03）。
- 互換性: Task Aのschema・理由コードの変更なし、既存のartifactのmigrationなし。

## 3. OI-03 Trial Wall・Hard Maximum・Scenario Budget・Run Budget・Graceの規則

### 3.1 Task Aとの関係（事実）
- Task AのReproContractとRuntimeProfileに、timeout・予算のfieldは無い。ReproContractが持つのは `scenarios[].trials`（cellごとの試行数）で、RuntimeProfileは `minimumTrials`（Task Aの最小は3）。
- design.md §7.2の「値はRuntimeProfileの上限の範囲でContractの宣言から決める」は、Task Aを変えない限りそのままは実現できない。
- **設計（HD-B2P-04 = APPROVED）**: 時間の上限はTask Bの私的なRunner Policy（versionつきのconfig。digestをExecutionEvidenceに記録）に置く。Task Aのartifactにfieldを足さない。Contractからは試行の数だけを読む。Task Aに時間の宣言を足すかは将来の候補（HD-B2P-04）。

### 3.2 規則（値はHuman Policy、実測とは区別する）
（B2-P0 Final Amendment、`B2_P0_ACCEPTED_WITH_AMENDMENTS`: Remote Independent Auditの指摘により、この節と §4.2 を局所修正した。初版の `trialBound` は VM overhead と試行の時間を区別せず、Admissionと実行時の期限を分けていなかった。）

#### 3.2.1 量（Private Runner Policyの項目。HD-B2P-04 = APPROVED: version・digestつきのTask Bの私的なRunner Policyに置き、Task Aの契約は変えない）
| 量 | 定義 | 実測で支えられるもの | 値の種類 |
|---|---|---|---|
| `trialWall` | 1試行のtargetのwall clock（実行単位のwatchdogが測る） | 2 s・5 sでの強制（2115 ms・5116 ms） | 既定値の候補 5 s（MEASURED_CANDIDATE） |
| `trialWallHardMax` / `trialWallUserRange` | 利用者が設定できる `trialWall` の上限と範囲 | 5 sまでの強制だけ | HUMAN_POLICY（HD-B2P-05） |
| `grace` | TERMから `cgroup.kill` までの猶予 | 1・2・5 s（2 sで遅延1500 msまでGRACEFUL） | 候補 1 s / 上限 2 s（MEASURED_CANDIDATE） |
| `killReapBound` | `cgroup.kill` の後にunitのcgroupが空になるまでの上限 | KILLEDの全runが許容1500 ms以内 | harnessの定数 2 s（製品で再確認） |
| `reapBound` | launcher・capture readerの回収の上限 | 合成の試験だけ（EC-ACC-46） | harnessの定数 各5 s＋強制2 s |
| `unitSetupAllowance` | 実行単位の準備（limitのreadback・mount・作業dirの確認）の上限 | 無し | HUMAN_POLICY |
| `vmOverheadAllowance` | 1試行のVMの作成・起動・runtimeの照合・Evidenceの収集・削除の確認の上限。**`TRIAL` の区間（§4.2）を含まない** | 無し（`NOT_MEASURED`） | HUMAN_POLICY（HD-B2P-07、§4.2の計測で置き換える） |
| `preflightAllowance` | 入力・profile・digest・Policyの検査の上限（VMを作らない） | 無し | HUMAN_POLICY |
| `materializationAllowance` | 依存のmaterialization（別の使い捨てのVM、design.md §8.1）の作成から削除の確認までの上限 | 無し | HUMAN_POLICY（B2-P4bで計測） |
| `finalCleanupAllowance` | 最後の試行の後のrunの回収（ledgerの照合、一時dirの削除）の上限 | 無し | HUMAN_POLICY |
| `runBudget` | 1 runの時間の上限 | 無し | HUMAN_POLICY（HD-B2P-06） |

#### 3.2.2 二重計上を避ける区間の分け方
1試行は、controllerの単調時計（hostのControllerが持つmonotonic clock。wall clockは診断のためだけに併記）で次の区間に分ける。各区間は1つの量だけで見積もる。
| 区間（§4.2） | 見積もる量 |
|---|---|
| `VM_CREATE` ＋ `VM_BOOT_READY` ＋ `RUNTIME_VERIFIED` | `vmOverheadAllowance` の一部 |
| `TRIAL`（実行単位の作成の開始〜実行単位の削除の完了） | `unitSetupAllowance + trialWall + grace + killReapBound + reapBound` |
| `EVIDENCE_COLLECTED` ＋ `VM_DELETE_VERIFIED` | `vmOverheadAllowance` の一部 |
- `trialBound = vmOverheadAllowance + unitSetupAllowance + trialWall + grace + killReapBound + reapBound`。`vmOverheadAllowance` は `TRIAL` を含まないので、targetの時間を二度数えない。
- `scenarioBound(s) = Σ_cell trials_s[cell] × trialBound`（試行の数はReproContractの `scenarios[].trials` だけから読む）。
- **Admission Estimate**: `admissionEstimate = preflightAllowance + materializationAllowance + Σ_s scenarioBound(s) + finalCleanupAllowance`。

#### 3.2.3 Admission（VMを作る前。見積もりの判定）
- 次のどれかなら実行しない（fail-closed）: `admissionEstimate > runBudget`、`trialWall` が `trialWallUserRange` の外、`grace` が [1, 2] s の外、試行の合計が0、Policyの版が未知、Policyのdigestが計算・記録できない、どれかのallowanceが未設定・0以下・有限でない。
- 結果（B2-P1a Authorization Migrationで訂正。Human Decision `B2_P1A_AUTHORIZATION_PROPOSAL_ACCEPTED_WITH_AMENDMENT`）: run全体が `preflight → failed`（design.md §7.1の許された遷移）。VMは作らない。**run全体のAdmissionの拒否ではRunRecordを生成しない**（何も実行していない試行の記録を捏造しない）。代わりに、Task Bの私的な **AdmissionDecision** に次を記録する:
  - `decision = ADMISSION_REJECTED`
  - 閉じた拒否の理由（1つ以上）: `ESTIMATE_EXCEEDS_RUN_BUDGET`・`TRIAL_WALL_OUT_OF_RANGE`・`GRACE_OUT_OF_RANGE`・`NO_TRIALS`・`POLICY_INVALID`・`ALLOWANCE_INVALID`・`ARTIFACT_VALIDATION_FAILED`（§2.3、Final Audit Fixesで追加）・`ENGAGEMENT_METHOD_MISMATCH`（§2.3）・`RESOURCE_POLICY_INCONSISTENT`（§5.3）
  - Runner Policyの `policyVersion` と `policyDigest`（digestが計算できなければ `POLICY_INVALID` で、digestの欄は `NOT_COMPUTABLE`）
  - `admissionEstimate` と `runBudget`（計算できない場合は `NOT_COMPUTABLE`。推定で埋めない）
- Task Aとの関係: RunRecordが1件も無いので、Task AへはRunRecordを渡さない。必要な試行が欠けた入力は、Task Aのgate（S6の完全性）でPASSにならない（Acceptance B2P-ACC-09）。Task Aの契約・理由コードは変えない。
- 個々の試行のRunRecordを、試行ごとの準備の失敗（実行単位の準備、digestの不一致など。design.md §9.3）でどう生成するかは、B2-P4aで判断する（この訂正はrun全体のAdmissionだけを対象にする）。
- Admissionは見積もりの判定で、実行の時間を保証しない（allowanceが実際より小さければ実行時に期限を超えうる）。実行時の保証は§3.2.4の期限で行う。

#### 3.2.4 Run Deadline（実行中。単調時計での検出と停止）
- `runDeadline = runStart + runBudget`（`runStart` = preflightの開始の単調時計の値）。Controllerは次の時点で `now` と比べる: 各状態の遷移の前、各試行のVMを作る前、targetの実行中は一定の間隔（間隔はPolicyの値）。
- 新しい作業を始める条件: 次の試行を始めるのは `now + trialBound + finalCleanupAllowance ≤ runDeadline` のときだけ。満たさなければ、その試行と残りの試行を始めない。
- 実行中の期限の超過（allowanceが実際より小さかった場合）:
  1. 実行中のtargetがあれば、実行単位のwatchdogと同じ手順で止める（TERM → `grace` → `cgroup.kill` → 回収の確認、上限 `killReapBound + reapBound`）。
  2. 状態は `running → collecting → failed`（または試行の準備中なら `starting → failed`）。`ready` にいる場合は次の `starting` で期限を確かめて `starting → failed` にし、実行単位を作らない。どれもdesign.md §7.1の許された遷移の中で行い、状態機械を変えない。
  3. `failed → cleaning`: そのVMの削除と確認、ledgerの照合。
  4. 回収を確かめられたら `cleaned`。確かめられなければ `recovery_required`（成功として報告しない。runの結果は「回収未確認」）。
- 期限の超過は利用者の取消ではないので、`CANCELLED` を使わない。
- hostのsuspend: macOSの単調時計はsleep中に進まないことがある。wall clockとの差がPolicyの閾値を超えたら、そのrunの時間の記録を `VERIFY_ERROR` にし、期限の保証を主張しない（記録に残す）。

#### 3.2.5 試行の結果の区別（Task Aの理由コードは変えない）
| 状況 | RunRecord | Task Aでの見え方 | 私的なExecutionEvidence |
|---|---|---|---|
| 開始した試行がtrialのwallで止まった | 作る。`interrupted`（`TIMEOUT`） | `run_interrupted` | `timeoutScope = TRIAL_WALL` |
| 開始した試行がrunの期限で止められた | 作る。`interrupted`（`TIMEOUT`） | `run_interrupted` | `timeoutScope = RUN_DEADLINE` |
| run全体のAdmissionで拒否（何も始めていない） | **作らない** | RunRecordが無く、Task AのgateでPASSにならない | AdmissionDecision `ADMISSION_REJECTED`（閉じた理由、policyVersion・policyDigest、admissionEstimate、runBudget） |
| Admissionは通ったが、runの期限のために始めなかった試行 | **作らない**（実行していない試行に実行の状態を付けない） | S6の `evidence_incomplete`（PASSにならない） | `NOT_STARTED_RUN_DEADLINE`（試行ごと） |
- 「開始」の定義: その試行の実行単位でtargetの `PRE_EXEC` を記録した時点。
- 開始の前に期限で止めた試行（VMを作っただけ、実行単位の準備の途中）: targetは動いていないので「始めなかった試行」と同じ扱いにする。RunRecordは作らず（S6で `evidence_incomplete`）、私的に `STOPPED_BEFORE_TARGET_RUN_DEADLINE` を記録する。design.md §7.1の `starting` の失敗の理由 `runtime_preflight_failed` は準備そのものの失敗（limitのreadbackの不一致、作業dirの確認の失敗など）にだけ使い、期限による停止には使わない。この区別はHD-B2P-15で確認する。

#### 3.2.6 時間の上限の保証の範囲（正確な説明）
- 保証するもの: (1) runの期限を過ぎた後に、新しい試行・新しいVMを始めない。(2) 期限の時点で動いているtargetは、`grace + killReapBound + reapBound` の中で止めて回収を確かめる（確かめられなければ `recovery_required`）。
- 保証しないもの: (1) VMの削除・ledgerの照合の終わる時刻（Limaの応答に依存する。上限つきで待ち、超えたら `recovery_required`）。(2) hostのsuspend中の時間。(3) allowanceが実際より小さいときのAdmissionの正しさ。
- 失敗したcleanupは成功として報告しない: VMの削除が `DELETED` と確かめられなければ、runは `cleaned` にならず `recovery_required` で、結果は「回収未確認」。次のrunはledgerの回収が解決するまで始めない（B2 EntryのEC-ACC-25と同じ規則）。
- 反対意見: (a) Admissionが保守的だと、実際には間に合うrunも拒否する。→ allowanceは§4.2の計測で置き換える。(b) 始めなかった試行のRunRecordを作らないと、理由がTask Aから見えない。→ Task Aの閉じた集合を変えないため、理由は私的なExecutionEvidenceに残す（design.md §9.4）。

### 3.3 Wallの選択肢（B2E.11 §3.4の続き）と推奨
| 案 | 内容 | 反対意見 |
|---|---|---|
| W-B1 | `trialWallHardMax` を方針の値（例: 60 s）にし、長いwallの強制はB2-P2の受入で実測するまで、測った最大の値（5 s）を超える設定を拒否する | 実測までは実際のprojectのtestをほとんど実行できない |
| W-B2 | `trialWallHardMax` を方針の値にし、未測定のまま許す | 長い時間での強制の精度が分からない（安全性の主張ができない） |
| W-C（推奨） | W-B1＋scenario / run予算（§3.2）。長いwallの強制の実測（B2P-ACC-23）がPASSした値まで、`trialWallHardMax` を段階的に上げる | 値が決まるまでの間、利用できる範囲が狭い |
- 推奨（RECOMMENDED）: **W-C**。方針の値は人間が決め（HD-B2P-05・06）、実測で確かめた値と別に記録する。graceは候補の[1, 2] sの外を許さない（5 sではKILLEDのrunが無く、上限を測れていない）。

## 4. OI-04 FRESH_VM_PER_TRIALの維持とVM Overheadの計測の設計

### 4.1 決定（DECIDED、B2E.11 §0 Amendment）
- `FRESH_VM_PER_TRIAL` を維持する。VMの再利用（側ごと・runごとのVM、Option B）は選択肢に含めない。覆すには別のHuman Gateと新しい実測（TB-ACC-03の再評価）が要る。
- VMの作成・削除のoverheadは `NOT_MEASURED`。B2E.11 §3.4の「約2分台」はprivateなfileの更新時刻からの読みで、計測値ではない。予算の値に使わない。

### 4.2 計測の設計（実行はB2-P1の受入で、別の承認の後。B2-P0 Final Amendmentで局所修正）
- HD-B2P-08 = APPROVED: v1のVMの並列度は1。`FRESH_VM_PER_TRIAL` を維持する。
- Controllerが、各試行のVMについて、controllerの単調時計で次の区間を記録する（私的なExecutionEvidence。Task AのRunRecordに足さない）。区間は重ならず、連続する。
| 区間 | 始まり → 終わり | 分類 |
|---|---|---|
| `VM_CREATE` | 作成の要求 → 作成の完了 | VM overhead |
| `VM_BOOT_READY` | → guestのAgentの応答 | VM overhead |
| `RUNTIME_VERIFIED` | → Node.jsの照合の完了 | VM overhead |
| `TRIAL` | 実行単位の作成の開始 → 実行単位の削除の完了（targetの実行と停止を含む） | **VM overheadに含めない**（`unitSetupAllowance + trialWall + grace + killReapBound + reapBound` で見積もる） |
| `EVIDENCE_COLLECTED` | → Evidenceの収集の完了 | VM overhead |
| `VM_DELETE_VERIFIED` | → 削除の確認（`DELETED`） | VM overhead |
- `vmOverhead = VM_CREATE + VM_BOOT_READY + RUNTIME_VERIFIED + EVIDENCE_COLLECTED + VM_DELETE_VERIFIED`（`TRIAL` を除く）。preflight・materialization・runの最後の回収は試行のVMの区間ではないので、それぞれ `preflightAllowance`・`materializationAllowance`・`finalCleanupAllowance` の計測（同じ単調時計）で別に扱う。
- 欠けた区間・重なり・時計の逆転・削除の未確認は、その試行のoverheadを `VERIFY_ERROR` にし、統計に入れない（0や平均で埋めない）。
- 統計: 区間ごとと `vmOverhead` の合計について、件数・中央値（通常の中央値。§7）・最大・p90（件数が足りなければ `NOT_ESTABLISHED`）。`vmOverheadAllowance` の候補は観測の最大×係数（方針の値）で、人間が採用するまで置き換えない。
- 反映: §3.2.1の `vmOverheadAllowance` を採用した値で置き換える。採用までは方針の保守的な値（HD-B2P-07）を使う。
- 費用への注意（推定）: 1試行の時間はVMの作成・削除が主になりうる。並列度1のため、runの時間は試行の数に比例する。

## 5. OI-05 Memory cgroupと4つのtmpfsの競合を防ぐResource Policy

### 5.1 問題（事実と推定）
- 事実: tmpfsのpageはunitのmemory cgroupに課金される（`disk_s256_above` のmemory peak 294,113,280 bytes）。harnessのinner unit scriptは `/tmp`・`/var/tmp`・`/dev/shm`・`/run/b1u` に、同じ大きさのtmpfsを4つ置く。
- 推定（未測定）: memory 128 MiBとdisk 256 MiBを組み合わせると、ENOSPCの前にOOMになり、原因を `RESOURCE_LIMIT(memory)` と取り違える。書き込める合計は1つの大きさの4倍になりうる。

### 5.2 選択肢
| 案 | 内容 | 利点 | 反対意見・危険 |
|---|---|---|---|
| T-A | 4つのtmpfsのまま、`memory.max ≥ 4 × diskLimit + workingMemory` をpreflightで要求 | layoutを変えない（TB-ACC-03の前提が同じ） | memoryの要求が大きい（disk 64 MiBでも 256 MiB＋作業分） |
| T-B | 1つのtmpfs（大きさ `diskLimit`）を作り、書き込める場所（`/tmp`・`/var/tmp`・`/dev/shm`・作業dir・HOME・出力）をその中のdirectoryのbind mountにする。`memory.max ≥ diskLimit + workingMemory` を要求 | 書き込みの合計が `diskLimit` で決まる。ENOSPCがOOMより先に起きる関係を規則で作れる | 書き込める場所のlayoutが変わるので、TB-ACC-03（全ての書き込み可能な場所のcanary）を実測し直す必要がある。`/dev/shm` をbind mountにしたときのPOSIX共有memoryの動作を確かめる必要がある |
| T-C | 4つのtmpfsの大きさを別々にし（例: `/dev/shm` を小さく）、合計で規則を作る | 用途ごとに調整できる | 値がどれも未測定。規則が複雑 |

### 5.3 推奨（RECOMMENDED。B2-P0 Final Amendmentで局所修正）
- **T-B＋不変条件**: `memory.max ≥ diskLimit + workingMemory`。`workingMemory` は方針の値（初期値の考え方は baseline peak 23.4 MiB × 4 ≈ 96 MiB。baselineは合成の小さなfixtureなので、実際のworkloadには小さすぎる可能性がある。HD-B2P-09）。
- **訂正**: 初版は「例: memory 128 MiB と disk 256 MiB」を拒否の例にしたが、**候補の既定値の組み合わせ memory 128 MiB・disk 64 MiB も不変条件を満たさない**（64 + 96 = 160 > 128）。この組み合わせはrun全体のAdmissionで拒否される（RunRecordを作らず、AdmissionDecisionの閉じた理由 `RESOURCE_POLICY_INCONSISTENT`。§3.2.3）。したがって、EC-03の候補（memory 128 / disk 64）を、そのまま製品の既定値の組み合わせにしてはならない。
- 測定した値の格子での判定（`workingMemory = 96 MiB` の場合。推定の計算で、組み合わせの実測ではない）:
| memory（行）/ disk（列） | 16 MiB | 64 MiB | 256 MiB |
|---|---|---|---|
| 64 MiB | 拒否（112 > 64） | 拒否 | 拒否 |
| 128 MiB | 許可（112 ≤ 128） | **拒否（160 > 128）** | 拒否 |
| 256 MiB | 許可 | 許可（160 ≤ 256） | 拒否（352 > 256） |
| 512 MiB | 許可 | 許可 | 許可（352 ≤ 512） |
  - 参考: T-A（4つのtmpfsのまま、`memory.max ≥ 4 × diskLimit + workingMemory`）では、128 MiBの行は全て拒否（16 MiBでも 160 > 128）、256 MiBは16 MiBだけ、512 MiBは16・64 MiBだけが許可。
- 既定値の組み合わせの決め方: 製品の既定値は「候補」から自動で昇格しない。人間がHuman Gateで、(memory, disk, workingMemory) の組み合わせを1つ（と、利用者が選べる組み合わせの閉じた表）として決める（HD-B2P-16）。その組み合わせは、(1) 不変条件を満たし、(2) 組み合わせの実測（B2P-ACC-17）と memory×tmpfs の実測（B2P-ACC-16）を通ってから採用する。
- 実装（B2-P1a Final Audit Fixes `dc35f25`）: B2-P1aではHuman Decisionと実測Evidenceの真正性を独立に検証できないので、`evaluateResourceAdoption` は組み合わせと前提条件の構造だけを検査し、常に `NOT_ADOPTED` / `NOT_VERIFIED` を返す（自己申告のHuman Gate IDとmeasured PASSから `ADOPTED` にしない）。`ADOPTED_RESOURCE_DEFAULTS` は空、`productResourceDefault()` は `NOT_ESTABLISHED`。`ADOPTED` の判定は、Human Decisionと固定した実測Evidenceのdigest・発行元・対象の組み合わせを検証する後続のWPの対象（未実装・未承認）。
- 分類: ENOSPCの観測（tmpfsの空き0）が先なら `RESOURCE_LIMIT(disk)`、OOMの観測が先なら `RESOURCE_LIMIT(memory)`。両方なら両方の種類を記録する（既存の `classifyTermination` の閉じた規則）。推定で片方を消さない。
- 条件（維持）: tmpfsのlayoutの変更（T-B）は、TB-ACC-03（全ての書き込み可能な場所のcanary）と TB-ACC-07（資源の制限）を実際のbackendで再び通るまで採用しない（B2P-ACC-11・16・17）。通らなければT-A（layoutを変えず、memoryの要求を大きくする）に戻す。隔離を弱めてmemoryを節約しない。
- 反対意見: T-Bは隔離の境界のlayoutの変更で、B1で承認した形と違う。→ だから実測とHuman Gateを入口の条件にする（HD-B2P-09）。

## 6. OI-06 Resource組み合わせ試験・実workload試験・長時間Timeout試験の計画

全て実際のbackendの実行で、この段階では実行しない。各試験の実行は別のHuman Authorization（HD-B2P-10）。FRESH_VM_PER_TRIALを守る。入力は公開情報と合成の値だけ。

| 試験 | 内容 | 合格の条件 | 受入 |
|---|---|---|---|
| 組み合わせ | 採用の候補の値を全て同時にかけ、資源ごとにaboveのworkload（memory・pids・disk・stdout・stderr・wall）を1つずつ超えさせる。他の資源は候補の値のまま | 超えた資源だけが `RESOURCE_LIMIT`（または `TIMEOUT`）で分類され、取り違えが無い。belowの完了は `VALID_COMPLETION` | B2P-ACC-17 |
| memory×tmpfs | §5の不変条件の境界（`memory.max = diskLimit + workingMemory` の前後） | 不変条件を満たす組み合わせではENOSPCが先、満たさない組み合わせはpreflightで拒否 | B2P-ACC-16 |
| 実workload | 公開のOSSのpackageのtest（版とlockfileを固定、registryだけから取得、合成の入力）を候補の上限で実行 | 完了または上限での停止が正しく分類される。時間・memory・pidsのpeakを記録（候補の見直しの材料） | B2P-ACC-24 |
| 長時間timeout | `trialWall` を 30 s・120 s・`trialWallHardMax` で強制 | 停止が `trialWall + 許容` 以内、`TIMEOUT` → `interrupted`、回収が完了 | B2P-ACC-23 |
| VM overhead | §4.2の区間の計測を、件数を決めて繰り返す（件数はHD-B2P-07） | 全区間がそろい、統計が出る。欠けた区間はVERIFY_ERROR | B2P-ACC-05 |
| CPU | quotaごとに3回以上（偶数件の中央値の問題を避ける）。25 %の判定の余裕（Corrigendumで約7 %）を確かめる | 候補の判定が再現する | B2P-ACC-25 |

## 7. OI-07 `sanitize-evidence.mjs` のmedianの扱い

- 事実: `tools/b2-entry/sanitize-evidence.mjs` の `median` は下側の中央の値（`s[floor((n − 1) / 2)]`）。observer overhead（`medianObserverOverheadMs`）に使う。各3回で全て有効なら影響しない。tracked summaryには反復ごとのdurationが無いので、94-VM Full Probeで偶数件だったか（つまり影響があったか）はraw Evidenceを読まないと分からない（`NOT_DETERMINABLE_WITHOUT_RAW`）。
- 選択肢: (a) harnessのsanitizerを `lib/resource.mjs` の `median` に揃える（`b2_entry_acceptance_tests` の範囲の小さな修正、試験つき）。(b) harnessは過去のEvidenceを作った道具として変えず、製品だけ正しく作る。
- 推奨（RECOMMENDED）: **(a)をB2-P0の外の別の小さなpatchとして行う**（この段階は文書だけ）。過去の測定JSONは書き換えない。94-VMのobserver overheadのCorrigendumは、利用者がTerminalでrawから閉じた数値だけを照合した場合に限り記録する（Kiroはrawを読まない）。製品では、統計の関数を1つの共有moduleにし、通常の中央値だけを使う（B2P-ACC-06）。HD-B2P-11。

## 8. OI-08 Grace KILLEDの製品診断（TARGET_NOT_RETURNEDとSETUP_FAILEDを混同しない）

- 事実: harnessの `b2e_exec_eval` は `SETUP_COMPLETE` 以外を全て `SETUP_FAILED` にする。Grace KILLEDのrunはpost recordが `PRE_EXEC` で止まり（`cgroup.kill` がinner scriptも終わらせる）、`targetStarted = YES` なのに `targetExecution = SETUP_FAILED` になる。
- 製品の診断（RECOMMENDED、私的なExecutionEvidenceの閉じた語彙。Task Aは変えない）:
| 状況 | 診断の token | executionStatus（Task A） | terminationCause |
|---|---|---|---|
| `PRE_EXEC` の前に止まった | `SETUP_FAILED_AT_<STAGE>` | `runtime_preflight_failed`（unitの準備の失敗）または `runner_error`（Agentの障害） | 無し / `RUNNER_FAILURE` |
| targetが起動し、controllerがTERM / `cgroup.kill` で止め、post recordが失われた | `TARGET_NOT_RETURNED_AFTER_CONTROLLER_KILL` | `interrupted` | `TIMEOUT`（または `RESOURCE_LIMIT`・`CANCELLED`） |
| targetが起動し、controllerが止めていないのにpost recordが失われた | `TARGET_NOT_RETURNED_UNEXPLAINED` | `runner_error` | `RUNNER_FAILURE` |
| targetが戻り、post recordが完全 | `TARGET_RETURNED` | 終了の原因の表（design.md §9.3）どおり | 観測した原因 |
- 判定の材料はcontroller所有の事実だけ（stageの列、watchdogの記録、kill前の状態、回収の結果）。targetの出力は使わない。
- fail-closed: stageの列が不正・矛盾、watchdogの記録の欠落 → `TARGET_NOT_RETURNED_UNEXPLAINED`（`runner_error`）。`TARGET_NOT_RETURNED_AFTER_CONTROLLER_KILL` はwatchdogの `KILL_ATTEMPTED`・kill前POPULATED・kill成功・kill後EMPTYが全てそろったときだけ。
- 反対意見: 診断の語彙が増えるとExecutionEvidenceの互換性の管理が要る。→ 閉じた語彙として版を付ける（ExecutionEvidenceのschemaVersion）。

## 9. Security Boundaryとfail-closedの条件（まとめ）

| 境界 | 守るもの | fail-closedの条件 | 失敗の写し |
|---|---|---|---|
| host ↔ VM（Controller） | hostのfilesystem・認証情報・socket・network | Limaの構成の確認（TB-ACC-32）が1つでもNO、pinの不一致、VMの削除の未確認、ledgerの未解決のVM | 実行しない / 次の試行を始めない（`runtime_preflight_failed`・`runner_error`） |
| VM ↔ 実行単位（Agent） | 試行の独立、資源、network deny | limitのreadbackの不一致、作業dirの確認の失敗（EC-ACC-51）、tmpfs・memoryの不変条件の違反、回収の未完了 | `runtime_preflight_failed` / `runner_error`、診断token（§8） |
| 観測者 ↔ target（strace） | engagementの真実性 | tracerの開始の失敗、不完全なtrace、parseの失敗、lineage不明、binding不明、targetの未完了 | engagementを `extractor_failed`（ok にしない）。自動fallbackなし |
| Runner ↔ Task A | 判定の独立 | Task Aの検証関数を通らない出力、methodIdの不一致（§2.3） | 出力しない / AdmissionDecision `ENGAGEMENT_METHOD_MISMATCH`（RunRecordを作らない） |
| 予算 | runの時間の有界性 | §3.2.3のAdmissionの拒否、§3.2.4のRun Deadline（単調時計） | 実行しない（AdmissionDecision `ADMISSION_REJECTED`、RunRecordを作らない） / 次の試行を始めない（`NOT_STARTED_RUN_DEADLINE`）/ 実行中のtargetを止めて回収、未確認は `recovery_required` |
| supply chain | runtimeの同一性 | §1.3の全ての不一致 | pinを更新しない・実行しない |

## 10. B2-P1〜P4の実装分割とAcceptance

security boundaryごとに分け、1つのWork Packageで境界をまたがない（design.md §15の方針）。各WPは別のHuman Authorization（scope）とreviewの後に始める。どのWPでもMeasured Verificationを有効化しない。

### B2-P1 Controller・VM lifecycle・予算・runtime（境界: host ↔ VM）
内容: Runner Controller、FRESH_VM_PER_TRIALのVMの作成・削除・確認、write-aheadのrun ledgerとrecovery、Runner Policy（予算、§3）とpreflight、VM overheadの区間の記録（§4.2）、Node.js pinの照合（§1.3の実行時の部分）。
| ID | 受入 | 試験の方法 | 対応 |
|---|---|---|---|
| B2P-ACC-01 | 試行ごとに新しいVMを作り、削除を確認してから次の試行を始める。確認できなければ止まる | U（合成のledger）・R | TB-ACC-03・08 |
| B2P-ACC-02 | Controllerの強制終了の後、ledgerからVM・一時dirを全て回収する | R | TB-ACC-10 |
| B2P-ACC-03 | Admission: 範囲外のwall・grace、`admissionEstimate > runBudget`、試行0件、未設定・0以下・有限でないallowance、Policyの版・digestの欠落を拒否し、VMもRunRecordも作らず、AdmissionDecision（`ADMISSION_REJECTED`、閉じた理由、policyVersion・policyDigest、admissionEstimate、runBudget）だけを返す | U | TB-REQ-16・§3.2.3 |
| B2P-ACC-04 | Run Deadlineで次の試行を始めず、`NOT_STARTED_RUN_DEADLINE` を記録し、Task AではPASSにならない | U・I | TB-ACC-09・18・§3.2.4 |
| B2P-ACC-05 | VM overheadの全区間を記録し、欠落・逆転はVERIFY_ERROR | U（合成の時刻）・R | OI-04 |
| B2P-ACC-06 | 統計の共有moduleが通常の中央値（2件・3件・空）を返す | U | OI-07 |
| B2P-ACC-07 | Node.js pinの不一致（SHASUMS・archive・ELF・版）で実行しない | U・R | TB-REQ（§8.4） |
| B2P-ACC-08 | Run Deadline: 偽の単調時計で、期限の前後・試行の境界・実行中の超過を与え、新しい試行を始めない・実行中のtargetの停止の手順に入る・`cleaned` / `recovery_required` を正しく選ぶ・`CANCELLED` を使わない | U（偽の時計） | §3.2.4・§3.2.6 |
| B2P-ACC-09 | 試行の結果の区別: 開始した試行のTIMEOUT（`TRIAL_WALL` / `RUN_DEADLINE`）はRunRecordを作り `interrupted`、始めなかった試行・開始前に止めた試行はRunRecordを作らずTask AでPASSにならない、run全体のAdmissionの拒否はRunRecordを作らずAdmissionDecisionだけを残し、必要な試行が欠けた入力はTask AでPASSにならない | U・I | §3.2.5 |
| B2P-ACC-10 | VM overheadの区間が重ならず、`TRIAL` を `vmOverhead` に含めない（二重計上が無い） | U | §3.2.2・§4.2 |
| B2P-ACC-20 | Resource Policyの不変条件: 測定した格子（memory 64〜512 × disk 16〜256）で、§5.3の表どおりに許可・拒否する。memory 128・disk 64・workingMemory 96 は拒否。候補を自動で既定値にしない | U | §5.3 |
| B2P-ACC-21 | 既定値の組み合わせの採用の条件: Human Gateで決めた組み合わせだけを既定値にでき、その組み合わせが不変条件・B2P-ACC-16・B2P-ACC-17を満たした記録が無ければ採用の状態にならない | U（記録の検査）・R | §5.3 |

### B2-P2 Runner Agent・実行単位・資源（境界: VM ↔ 実行単位）
内容: root所有のRunner Agent、実行単位（namespace・cgroup v2・network deny）、作業dirをcwdにする設定（EC-ACC-51）、tmpfs layout（§5）、資源の上限・watchdog・grace・回収、終了の診断（§8）、stdout / stderrの上限つき取得。
| ID | 受入 | 試験の方法 | 対応 |
|---|---|---|---|
| B2P-ACC-11 | 全ての書き込み可能な場所のcanaryが次の試行から見えない（layout変更の後も） | R | TB-ACC-03 |
| B2P-ACC-12 | 資源ごとの超過が `RESOURCE_LIMIT`（種類つき）/ `TIMEOUT` になり、`behavioral_mismatch` にならない | U・R | TB-ACC-07・18 |
| B2P-ACC-13 | 終了の診断token（§8）がcontrollerの事実だけから決まり、`TARGET_NOT_RETURNED` を `SETUP_FAILED` と混同しない | U | OI-08 |
| B2P-ACC-14 | 作業dirの確認の失敗は `SETUP_FAILED_AT_UNIT_DIRS_READY` で、targetは起動しない | U・R | EC-ACC-51 |
| B2P-ACC-15 | network deny（internet・loopback・gateway・LAN・registry）が実行単位で効く | R | TB-ACC-04・06・19 |
| B2P-ACC-16 | memory×tmpfsの不変条件: 満たさない組み合わせはpreflightで拒否、満たす組み合わせではENOSPCが先 | U・R | OI-05 |
| B2P-ACC-17 | 候補の値の組み合わせで、超えた資源だけが分類される | R | OI-06・TB-ACC-07 |
| B2P-ACC-18 | stdout / stderrの切り詰め・byte数・digestの記録、内容がRunRecordに入らない | U・R | TB-ACC-17 |
| B2P-ACC-19 | grace: TERM → 期限 → `cgroup.kill`、kill前POPULATEDだけをKILLEDの根拠にし、回収は上限つき | U・R | EC-ACC-42・45・46 |

### B2-P3 Engagement observation（境界: 観測者 ↔ target）
内容: 製品の `strace -f -q -y` の観測者、traceのparser（EC-ACC-44・47・48の規則）、artifact binding（TargetArtifactManifest＋controllerの前後のdigest）、lineage、methodIdの一致検査（§2.3）。
| ID | 受入 | 試験の方法 | 対応 |
|---|---|---|---|
| B2P-ACC-31 | 対象依存を読む試行でtrue、読まない試行でfalse（ok、runner_recorded） | U・R | TB-ACC-13 |
| B2P-ACC-32 | self_claim・fake_trace・mock・無関係なprocessでtrueにならない | U・R | TB-ACC-14 |
| B2P-ACC-33 | tracerの開始の失敗・不完全なtrace（exit recordの欠落）・未解決のunfinished・不正なrecord・lineage不明・binding不明は `extractor_failed` | U・R | EC-ACC-44・47・48 |
| B2P-ACC-34 | `-qq` などexit recordを抑えるoptionが静的にFAIL | U | EC-ACC-48 |
| B2P-ACC-35 | RuntimeProfileとReproContractのmethodIdの不一致・未知の値は、VMを作る前のAdmissionで拒否（AdmissionDecision `ENGAGEMENT_METHOD_MISMATCH`、RunRecordを作らない） | U | OI-02 |
| B2P-ACC-36 | tracerあり・なしで決定的なfixtureの観測が一致（observer effect無し） | R | TB-ACC-13 |
| B2P-ACC-37 | 自動fallback（fanotify・inotifyへの切り替え）が無い | U（静的） | EC-02 |

### B2-P4 Evidence assembly（境界: Runner ↔ Task A）と materialization（境界: VM ↔ registry）
P4は2つの境界を持つので、P4a（Evidence assembly）とP4b（materialization・変更の適用）に分けて別々に承認する。
| ID | 受入 | 試験の方法 | 対応 |
|---|---|---|---|
| B2P-ACC-41 | RunRecordがTask Aの `validateRunRecord` を通り、`measured`・runner_recorded | I・R | TB-ACC-11・21 |
| B2P-ACC-42 | セル種別ごとのdigest binding | U・I | TB-ACC-12 |
| B2P-ACC-43 | 閉じたextractor registryと表せない値の `extractor_failed` | U | TB-ACC-29 |
| B2P-ACC-44 | ExecutionEvidenceの終了原因と写し（§9.3）、Task AのRunRecordにfieldが増えない | U・R | TB-ACC-31 |
| B2P-ACC-45 | 改変・古い・欠けたEvidenceをTask AがPASSにしない | I | TB-ACC-23 |
| B2P-ACC-46 | （P4b）materializationが別の使い捨ての環境でregistryだけを通し、lockfile・integrityの無い入力を拒否 | R | TB-ACC-20 |
| B2P-ACC-47 | （P4b）R1・P1に同じChangeSetを適用し、R0・P0には適用のEvidenceが無い | U・R | TB-ACC-15・16 |

### 横断（B3の前に）
| ID | 受入 | 試験の方法 | 対応 |
|---|---|---|---|
| B2P-ACC-23 | 長時間のtimeout（30 s・120 s・hard maximum）の強制 | R | OI-03・06 |
| B2P-ACC-24 | 実workload（公開のOSSのtest、固定の版） | R | OI-06 |
| B2P-ACC-25 | CPUのquotaごと3回以上の再測定 | R | OI-06・P2-1 |

試験の層: U = 単体（合成、network・VMなし）、I = Task Aとの統合（合成）、R = 実際のbackend（別のHuman Authorizationの後に利用者が実行）。

## 11. Human Decisionが必要な項目

| ID | 内容 | 推奨 |
|---|---|---|
| HD-B2P-01 | PGP署名の検証の方式（S-A / S-B / S-C）とgpgの導入 | S-C。gpgの導入は人間が行う |
| HD-B2P-02 | methodIdの最終の名前 | **APPROVED**: `node-external-file-access-trace/v1` |
| HD-B2P-03 | methodIdの一致検査をTask Aへ加えるか | v1はRunnerの側。Task Aへの追加は将来の候補 |
| HD-B2P-04 | 時間の上限をTask Bの私的なRunner Policyに置くか、Task Aに宣言を足すか | **APPROVED**: version・digestつきのPrivate Runner Policy（Task Aを変えない） |
| HD-B2P-05 | `trialWallHardMax` と user range の方針の値 | W-C。実測した値まで段階的に上げる |
| HD-B2P-06 | `runBudget` の値と、各allowance（preflight・materialization・unit setup・final cleanup）の暫定の値 | 保守的な値。期限では次の試行を始めず、実行中のtargetを止める（§3.2.4） |
| HD-B2P-07 | `vmOverheadAllowance` の暫定の値と、計測の件数 | 保守的な暫定値。計測で置き換えるまで変えない |
| HD-B2P-08 | VMの並列実行を設計に含めるか | **APPROVED**: v1の並列度は1、FRESH_VM_PER_TRIALを維持 |
| HD-B2P-09 | tmpfs layout（T-A / T-B / T-C）と `workingMemory` | T-B＋不変条件。TB-ACC-03の再実測を条件にする |
| HD-B2P-10 | OI-06の各試験（組み合わせ・実workload・長時間・VM overhead・CPU）の実行の承認 | WPの受入ごとに別々に承認 |
| HD-B2P-11 | sanitizerのmedianの修正の時期と、observer overheadのCorrigendum | B2-P0の外の小さなpatch。Corrigendumはrawを照合したときだけ |
| HD-B2P-12 | grace の既定値（1 s / 2 s） | 候補どおり1 s、上限2 s |
| HD-B2P-13 | 終了の診断tokenの語彙（§8）の採用 | 採用 |
| HD-B2P-14 | B2-P1の実装の承認（scope・`prep-policy.json` の更新） | B2-P1a = `HD_B2P_14_B2_P1A_IMPLEMENTATION_AUTHORIZED` → `B2_P1A_ACCEPTED`。B2-P1b＋P1d = `B2_P1BD_OFFLINE_IMPLEMENTATION_AUTHORIZED`（`TASK_B_B2_P1BD_OFFLINE_ONLY`）。B2-P1c = `B2_P1C_OFFLINE_IMPLEMENTATION_AUTHORIZED`（`TASK_B_B2_P1C_OFFLINE_BACKEND_ONLY`、codeと合成・オフラインの試験だけ。実VM・limactlの実行は未承認） |
| HD-B2P-15 | 開始の前に期限で止めた試行を「始めなかった試行」（RunRecordなし）とし、design.md §7.1の `starting` の `runtime_preflight_failed` を準備の失敗だけに使うこと | 採用 |
| HD-B2P-16 | 製品の既定値の (memory, disk, workingMemory) の組み合わせと、利用者が選べる組み合わせの閉じた表 | 不変条件を満たし、B2P-ACC-16・17を通った組み合わせだけ |
| HD-B2P-17 | design.md §7.1の状態の表で、試行ごとのVMの作成・削除をどう表すか（表の追補の要否） | **APPROVED（`HD_B2P_17_APPROVED`）**: 13状態と遷移の表は変えない。試行ごとのVMは状態ではなくledgerの資源のlifecycle（`RESOURCE_INTENT` → `RESOURCE_CREATED` / `RESOURCE_CREATE_FAILED` → `DELETE_REQUESTED` → `DELETE_VERIFIED` / `DELETE_UNCONFIRMED`）で表す。`starting` で作成、`collecting` で削除と確認、`collecting → starting` は全資源が `DELETE_VERIFIED` のときだけ。表の外の入口は1つだけ: Controllerのcrashを次回起動時にledgerから検出したとき `CRASH_RECOVERY_OPENED` で `recovery_required` に入る（design.md §7.2の正式のmodel） |

## 12. 未実測の条件とProduct Blocker

| 条件 | 状態 | 影響（Blocker） |
|---|---|---|
| VMの作成・削除のoverhead | `NOT_MEASURED` | B2-P1の受入（B2P-ACC-05）まで予算の既定値を決められない |
| 長時間（> 5 s）のwallの強制 | `NOT_MEASURED` | `trialWallHardMax` を5 sより上で使えない（W-C） |
| 候補の値の組み合わせ | `NOT_MEASURED` | 資源の既定値を採用できない |
| tmpfs layoutの変更（T-B）とTB-ACC-03 | `NOT_RUN` | T-Bを採用できない |
| 実workload | `NOT_MEASURED` | 候補の見直しができない |
| PGP署名の検証 | `NOT_PERFORMED` | 製品化（配布）の前に必要。B2-P1dでも未実施のまま（pinの更新の手順のBlocker） |
| 実際のNode.js archiveのオフライン照合（B2-P1d） | B2-P1cで実施（2026-11-05、読み取りだけ）: `VERIFIED_OFFLINE`・`APPROVED_PIN`・ELF64 LE AArch64 | 取得済みの `.phantom-private/b2-entry/assets/` のarchiveとSHASUMS256.txtを読んだだけ（実行・download・networkなし。archiveはrepositoryに追加しない）。RuntimeProfileは合成のもので、製品のRuntimeProfileとの照合は未実施 |
| guest内でのNode.jsの版・archの実行による確認 | `NOT_RUN` | B2-P1c以降。B2-P1dだけでruntime identityの実機の検証が終わったとは言わない |
| 実VMでの状態機械・ledger・回収（B2-P1b） | `NOT_RUN` | 偽のbackendだけで試験した |
| Lima backendの実機（B2-P1c） | `NOT_RUN` | 偽のtransportだけで試験した。実transportは実装しない（`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false`）。実機の受入は別のHuman Gate |
| 製品のprivate data directoryへのledgerの書き込み | `NOT_RUN` | `PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false`。試験用の一時directoryだけで検証 |
| 削除の成功の後・`DELETE_VERIFIED` の記録の前のcrash | 設計上の制約 | 作成済みのVMには `delete --force` の成功と不在の確認を要求する（B1の規則）ので、このcrashの後の回収は `recovery_required` に残り、人間の確認が要る（偽の成功を報告しない） |
| 実transport（process adapter）による実行 | `NOT_RUN` | `ProcessAdapter` の実装はsrcに無い（子processのAPIをimportしない）。`REAL_EXECUTION_ENABLED = false`、実行の入口のGateは常にREFUSED。1-VM Smokeは計画だけ（`b2-real-smoke-1vm-plan.md`） |
| 最小の環境変数でのlimactlの動作 | `NOT_RUN` | LIMA_HOME・HOME・固定のPATH・LANG=Cだけ。実機で未確認（Smokeの前提） |
| crashした書き手のlock | 設計上の制約 | 自動では外さない。運用者がlock fileのtokenを確かめて `breakStaleLedgerLock` で外す（所有processの生存の確認は未実装） |
| Human Authorizationの信頼の起点（B2 Pre-Smoke Hardening） | 未公開 | `TRUSTED_HUMAN_AUTHORIZATION_KEYS` は空。製品の検証は常に `trust_anchor_absent` でREFUSED。人間が鍵を作り、公開鍵を別のreviewで加えるまでSmokeは実行できない（Kiroは鍵を作らない） |
| 信頼できる時計 | 未決定 | `TRUSTED_WALL_CLOCK_AVAILABLE = false`。認可の有効期間を製品で検査できない（常に `trusted_clock_absent`） |
| OSのprocess binding | P0 Blocker | 監視の論理（`process-supervisor.ts`）だけ。`ProcessAdapter` とControllerの連鎖が同期で、TERM → grace → KILLを正しく段階的に送れない。非同期化か同期の待ち方のHuman Decisionが先 |
| lockの所有processの生存の確認 | 設計だけ | PIDの再利用のため、tokenだけのlockからは所有processの終了を証明できない。Run Registry・run ledgerのlockは運用者だけが外す |
| HEAD / codeのTOCTOU | 残るリスク（文書化） | 実行の前後と作成 / 準備 / targetの前にsnapshotを取り直す。読み込み済みのmoduleは読み直さない。digestは `packages/runner-controller` の `src/`＋`package.json` だけ |
| 同期のControllerとprocess監視（B2 Async Boundary Hardening） | 解消（code） | 非同期のController / backend / transport / 監視を実装し、同期と一致を確かめた。同期の実行の経路は退役。残るのはOSのbinding（`NOT_AUTHORIZED`） |
| OSのprocess binding・実行用のtimer・単調時計・VMの構成のwriter | 未実装（P0） | 製品のcapabilityの工場は常に拒否。bindingの契約は `b2-async-execution-boundary.md` §6 |
| Code digestの範囲 | 解消（code） | Manifest v2（両package・lockfile・policy・runtimeの依存・workspace link）。v1は拒否 |
| `NO_LEDGER_RECORDS` のrunのledgerの欠落 | 解消（code） | 空のledger fileを最初から作り、欠落を常に拒否 |
| 公開の製品入口（`startRun` / `startRunAsync` / 回収）の迂回 | 解消（code） | permit必須・同期の退役。permitはこの範囲では発行できない |
| 起動の所有権・遅れた起動・process groupの残存 | 解消（code、SYNTHETICALLY_VERIFIED） | 未確認ならrunを閉じない（`recovery_required`） |
| OS Process Binding・単調時計・timer・Config Writer | IMPLEMENTED（source only） | 実OSでの動作は `NOT_RUN`。製品の工場への接続と承認済みadapterの登録は `NOT_AUTHORIZED`（P0） |
| 製品の回収の入口 | 未実装（P1） | 回収のpermitを発行するorchestratorが無い。製品の回収は常に拒否 |
| PGIDの再利用・子の終了の後のgroupへのsignal | 解消（code、SYNTHETICALLY_VERIFIED） | 終了の後はsignalを送らず `recovery_required`。Node.jsの回収の順序の論証は `NOT_PROVEN`、実OSは `NOT_RUN` |
| 遅れた起動・handleのlifecycle | 解消（code、SYNTHETICALLY_VERIFIED） | 回収・group・releaseが確認されるまで未解決。所有の記録はcrashで失われる（人間の回収） |
| VM Config Writerのcrash一貫性・孤児 | 解消（code、一時directoryで SYNTHETICALLY_VERIFIED） | 孤児・置き換えは消さず `recovery_required`。fsyncの耐久性は `NOT_PROVEN`、本番のdirectoryは `NOT_AUTHORIZED` |
| Controller の crash で失われる所有の情報 | 解消（code、一時directoryで SYNTHETICALLY_VERIFIED） | Durable Ownership Journal（起動の前の intent、crash の後の再構成、次の run の拒否）。所有を解決する API は未実装（Human Gate）、本番の root への書き込みは `NOT_AUTHORIZED` |
| birth time が使えない file system での所有の誤認 | 解消（code、SYNTHETICALLY_VERIFIED） | 再起動の後は STABLE な birth time が無ければ所有を確定しない。Linux の実際の挙動は `NOT_PROVEN` |
| 同時の起動での所有の上限の超過 | 解消（code、SYNTHETICALLY_VERIFIED） | 起動の前の同期的な予約 |
| Path Shadow Resistance | `NOT_MEASURED` | 偽装への耐性を完全とは言えない（`YES_WITH_LIMITATION`） |
| RC-10・RC-11・H-A1 | `NOT_PROVEN` | 原因の主張をしない |
| sanitizerのobserver overheadが偶数件だったか | `NOT_DETERMINABLE_WITHOUT_RAW` | Corrigendumを書けない |

Product Blocker（どれかが残る間、B2をACCEPTEDにしない）: VM overheadの計測、長時間wallの強制、組み合わせの試験、tmpfs layoutの決定と再実測、既定値の組み合わせの決定（HD-B2P-16、候補の memory 128 / disk 64 は不変条件を満たさない）、methodIdの一致検査の実装、PGP署名の検証の手順。
B2-P1の実装の開始のBlocker: HD-B2P-02・04は APPROVED。HD-B2P-14はB2-P1a・B2-P1b＋P1dについて承認済み（上の表）、B2-P1cは未承認。他は受入のBlocker。
設計のgap（B2-P1bの前に解消）: design.md §7.1の状態の表は、側ごとのVMを前提に書かれていて、FRESH_VM_PER_TRIALでの試行ごとのVMの作成・削除の遷移を明示していない。B2-P1b（状態機械）の設計で、表を変えずに表せるか、追補が要るかを決める（HD-B2P-17）。→ **B2-P1bで解消**: 表は変えず、試行ごとのVMをledgerの資源のlifecycleで表した（§11 HD-B2P-17、design.md §16.7）。残る設計の衝突: design.md §7.1の `cancelling` は「未実行・実行中の試行は `interrupted`（`CANCELLED`）」とし、§3.2.5は「始めなかった試行はRunRecordを作らない」とする。B2-P1bは実行中の試行だけを `STARTED_CANCELLED`（RunRecordを作る）とし、取消で始めなかった試行は `NOT_STARTED_CANCELLED`（`NOT_DECIDED_IN_P1B`）として、B2-P4aの判断に残す。

## 13. 既存の文書との整合
- design.md: §3.1・§4.4（FRESH_VM_PER_TRIAL）を変えない。§7.2の「Contractの宣言から決める」は、Task Aにfieldが無いので、Runner Policyに置く設計（§3.1）で補う。§15のBatch B2をB2-P1〜P4に分ける（design.md §16.6）。
- tasks.md: §3（Batch B2）にB2-P0（この文書）とB2-P1〜P4（NOT_AUTHORIZED）を置く。
- B2E.11 Decision Record: OI-04を §0 Amendmentで訂正。OI-01〜08は、この文書の§1〜8で設計の案になった（決定はHuman Decision）。
