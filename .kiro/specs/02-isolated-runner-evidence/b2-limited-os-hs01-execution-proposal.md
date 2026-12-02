# B2 Limited OS — HS-01 Real OS Execution Proposal（次の Human Gate 向け、提案のみ）

- 作成: 2026-11-06、Authorization `TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY` の成果物
- 状態: **提案。この文書は何も許可しない。** 実 OS での HS-01 の実行は、次の独立監査、明示的な Human Decision、それを反映した別の commit の後にだけ可能になる。
- 前の提案 `b2-limited-os-authorization-proposal.md`（HS-01〜08）は、初回を HS-01 だけに絞った本提案に置き換える。
- 実装（code only、全て REFUSED）: `test/os-lifecycle-harness/real-entry.ts`（Entry の interface・条件のデータ検証・受入計画）、`real-os-evidence.ts`（REAL_OS_VERIFIED の発行条件、発行は常に REFUSED）、`.github/workflows/os-lifecycle-harness.yml`（inert）

## 1. 提案する Authorization
| 項目 | 提案 |
|---|---|
| Candidate Human Decision | `B2_HS01_REAL_OS_EXECUTION_AUTHORIZED` |
| Scope | `TASK_B_B2_LIMITED_OS_HS01_EXECUTION_ONLY`（phase `task-b-b2-limited-os-hs01-execution`） |
| basis | このBatchの commit を監査した SHA。実行の commit はこの SHA と一致すること |
| 新たに許可（案） | 子 process の起動（policy checker の label）・`os_process_binding_execution`・`actual_os_process_lifecycle_testing`・`os_lifecycle_harness_execution_enablement`・`real_os_binding_wiring`・`ci_real_os_job_execution`。HS-01 の1回の起動と、自分の group への存在確認（signal 0）だけに限る |
| 別に判断（案） | `real_os_verified_evidence_issuance`（REAL_OS_VERIFIED の発行）。実行の結果を見てから別に判断することを推奨 |
| 禁止のまま | `actual_process_signal_delivery`（SIGTERM / SIGKILL）を含む他の全ての denied（limactl・VM・guest・network・AWS・本番の private root / journal / config・製品の capability・Trusted Clock・Human Keys・製品の Measured・push・merge） |
| 回数 | workflow_dispatch の1回（失敗・RECOVERY_REQUIRED の後の再実行は再び Human Gate） |

対象外: HS-02〜08、SIGTERM / SIGKILL の検証、fork / grandchild、Controller Crash（ROS-13 / 17）、ROS-04、ROS-12、ROS-14、Production Runtime、AWS。

## 2. Command（固定）
`/usr/bin/true`、引数 `[]`、環境変数 `{ LC_ALL: "C" }`、shell `false`。同時に1 process、起動要求は1回。

## 3. Workflow 保護
- `.github/workflows/os-lifecycle-harness.yml`: `workflow_dispatch` だけ（inputs なし）、`ubuntu-24.04`、`permissions: {}`（workflow と job）、secrets・cache・checkout の credentials なし、`timeout-minutes: 5`、`concurrency`（group `os-lifecycle-harness`、cancel しない）。
- 現在: job は `if: false`、step は拒否を表示して `exit 1` だけ（checkout も harness も無い）。手動で dispatch しても何も実行しない。
- 有効化の commit（次の Gate の後）: `if: false` を外す、`actions/checkout`（SHA 固定、`persist-credentials: false`）、`actions/setup-node`（SHA 固定、cache なし）、`npm ci --ignore-scripts`、HS-01 の entry だけを実行する step。この差分を独立に監査する。`boundary.test.ts` の workflow の規則も同時に変える。
- GitHub Environment `phantom-os-lifecycle-hs01` に required reviewer を設定する計画。**この保護の存在は code から証明できないので NOT_PROVEN**。人間が repository の設定を確認して記録するまで、実行の前提を満たさない。
- 既存の `verify.yml` は変えない（`boundary.test.ts` が SHA-256 を固定）。

## 4. Root Policy
`<realpath(os.tmpdir())>/phantom-rc-private-root-*`、mode 0700、所有者は runner の user、symbolic link なし、repository の外、`.phantom-private` を含まない。本番の private root は使わない。開始時に Registry の `audit()` が空であること。

## 5. 実行条件（全て満たすまで REFUSED）
`validateRealOsHs01Request` がデータとして検査する:
- Authorization: decision・scope・`authorizedBy: human`・decisionId・reviewed commit（40 hex）・scenarios が HS-01 だけ・command が固定・`maxProcesses: 1`・limits が上限以下・workflow と Environment の名前。
- Request: scenario が HS-01、実行 commit = reviewed commit、CI の run id / attempt / workflow / `workflow_dispatch` / `ubuntu-24.04`、root が絶対 path、余分な key（environment・argv・configuration・primitive・operations）や関数・getter を含まない。
- Rejection Monitor が必須（`subscribe` が関数。実行時は解除関数を返すこと、返さなければ REFUSED）。
- Live policy が HS-01 の execution scope で、必要な項目を許可し、deny していない。
- Production Flags が全て false、Trusted Human Keys が空。
- それでも、この Batch の entry は無条件に `real_os_execution_not_authorized_in_this_scope`・`real_os_binding_not_wired` で REFUSED。

## 6. Blocker と NOT_PROVEN（実行の前に人間が判断）
| ID | 状態 | 内容 |
|---|---|---|
| `cwd_not_applied_by_binding` | CLOSED_IN_CODE（実OSでは NOT_PROVEN） | `createHs01ProcessPrimitive` が承認した root を子の cwd として明示し、起動の直前に root の同一性を再確認する（2026-11-06 Safety Closure、§12） |
| `real_binding_provenance` | CLOSED_IN_CODE | `bindingProvenanceOf`（factory・operations）と binding が発行する event trace。REAL の operations は export しておらず、この Scope では REAL の HS-01 primitive は存在しない |
| `real_operations_wiring` | BLOCKER | HS-01 の entry に実 operations を渡す変更（REAL_OPERATIONS を HS-01 の経路だけに公開する差分）は次の Gate で監査する |
| `group_formation_short_lived_child` | NOT_PROVEN | `/usr/bin/true` は live probe の前に終わりうる。A04(b) は NOT_PROVEN でも失敗ではない。決定的な group の形成の実証は HS-02 系（sleep）の後続 Gate を提案 |
| `executable_path_toctou` | NOT_PROVEN | binding は path で起動する。最後の同一性の検査と exec の間の差し替えは除けない |
| `network_isolation_not_guaranteed` | NOT_PROVEN | HS-01 は network を使わない（非使用）。Hosted Runner は network を遮断しない（遮断は主張しない） |
| `environment_required_reviewer` | NOT_PROVEN | §3 |

## 7. HS-01 Acceptance（A01〜A11、`HS01_ACCEPTANCE_STEPS`）
1. 固定の実行物の検証（開始時と起動の直前、dev / inode 一致）
2. durable な START_INTENT（fsync の後に起動要求）
3. 子の起動（STARTED、pid は診断用）
4. process group を3つの事実に分ける: (a) binding が `detached: true` を設定した（必須）、(b) exit の前の live probe が PRESENT（観測できれば OBSERVED、短命の子では NOT_PROVEN として明記、無条件 PASS にしない）、(c) exit の後に ESRCH で GONE（必須）
5. exit code 0、signal なし
6. `'exit'` と、その後の `'close'` の観測
7. 回収の確認（REAP_CONFIRMED）
8. group GONE
9. handle RELEASED
10. journal を file から replay: 1 record、INTENT・CONFIRMED・REAP・GONE・RELEASED・RESOLVED、観測で裏付け
11. Recovery 不要: cleanup の規則が空、Emergency Stop なし、未解決・未回収なし、signal を送っていない

安全の制約: 固定の command だけ、shell なし、owner-only の test root、process 1、timeout 5 s、出力 1024 bytes、run の予算 60 s、job 5 分、network 不要、PID / PGID による回収の kill をしない。

## 8. Failure Handling（`HS01_FAILURE_DISPOSITION`）
| 状況 | 扱い |
|---|---|
| Start Unknown / Journal Failure / Reap Unconfirmed / Group Unknown / Release Failed | RECOVERY_REQUIRED |
| 予期しない signal | RECOVERY_REQUIRED |
| exit code ≠ 0 | FAILED |
| Authorization の不一致・実行物の同一性の変化 | REFUSED（起動しない） |
安全な片付けを証明できなければ成功にしない。RECOVERY_REQUIRED の後は `b2-limited-os-harness.md` §5.2 の Operator Recovery 手順（hosted runner は job の終わりに破棄される）。

## 9. Evidence（`real-os-evidence.ts`）
必要な項目: Human Authorization の識別（decision・decisionId・scope）、reviewed commit、実行 commit、GitHub Actions の run id / attempt / workflow / event、runner の OS / kernel / image、Node.js の version、固定の command、binding の種類、journal の run id / session / digest / 本文、START_INTENT・起動の結果・exit・close・回収・GONE・release・送った signal、cleanup の監査、recovery の状態、Emergency Stop、scenario の verdict、limitations、完全性の digest。

REAL_OS_VERIFIED の候補になる条件（全て、`assessRealOsEvidenceEligibility`）:
1. 実 OS の実行が明示的に Authorized（authorization のデータと live policy の両方）
2. Scenario が HS-01
3. reviewed commit = 実行 commit
4. 実 OS の binding を使った（データでは `NODE_OS_PROCESS_BINDING`。binding が発行する provenance は Blocker）
5. journal を本文から replay でき、digest を再計算して一致
6. RESOLVED が観測（record id・command・events）と一致
7. 子の回収（STARTED・REAP_CONFIRMED・close、exit code 0、新しい group）
8. group GONE
9. handle RELEASED、signal を送っていない
10. cleanup / recovery の監査が成功
11. Emergency Stop なし
12. 未解決の所有なし
13. 完全性の digest が一致

- GitHub Actions の SUCCESS は条件に含めない（SUCCESS だけの候補は 15 以上の条件で不合格になることを試験で確認）。
- journal の SHA-256 の連鎖と完全性の digest は、偶発的・部分的な改変を見つけるだけで、改ざんの認証ではない（鍵も署名も無い）。
- 合成の Evidence（`evidence.ts`）は REAL_OS へ昇格しない（`synthetic_evidence_promotion_refused`）。
- この Batch の `issueRealOsVerifiedEvidence` は、条件を全て満たしても常に REFUSED。

## 10. Timeout / Resource
timeout 5 s、grace 2 s、回収の上限 2 s、出力 1024 bytes（本文は保存しない）、run の予算 60 s、job 5 分、process 1。

## 11. 次の Gate で人間が決めること
- D-HS01-1: Scope と許可項目（§1）を承認するか。
- D-HS01-2: `cwd_not_applied_by_binding` をどう解くか（binding の変更か、継承の受け入れか）。
- D-HS01-3: 実 binding の provenance の方式。
- D-HS01-4: Environment の required reviewer の設定を確認したか（記録）。
- D-HS01-5: REAL_OS_VERIFIED の発行を同じ Gate で認めるか、実行の後の別の Gate にするか。

## 12. HS-01 Real OS Safety Closure（2026-11-06、Authorization `TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY`、code only）
- 子の cwd: `createHs01ProcessPrimitive(operations, contract)` だけが cwd を設定する。root は `<tmpdir>/phantom-rc-private-root-*`、canonical、0700、所有者一致、link でない、repository と `.phantom-private` の外。作成時の device / inode / owner / mode を起動の直前に再確認し、違えば NO_CHILD（何も呼ばない）。汎用の primitive は変えていない。実 OS で cwd が適用されたことは NOT_PROVEN。
- Provenance: `bindingProvenanceOf` は binding が作った primitive にだけ `{ factory, operations }` を返す（plain object・Object.create・Proxy・subclass・own method・未凍結の prototype は undefined）。operations は REAL か INJECTED。HS-01 の factory には既定の operations が無く、REAL_OPERATIONS は export していないので、この Scope の primitive は全て INJECTED。brand だけで実 OS の実行とは認めない。
- Event trace: binding だけが追記する opaque な trace（START_REQUESTED・PROCESS_GROUP_CONFIGURED・CHILD_CWD_CONFIGURED・START_CONFIRMED・EXIT_OBSERVED・REAP_CONFIRMED・CLOSE_OBSERVED・GROUP_PROBE_RESULT・SIGNAL_REFUSED・HANDLE_RELEASED ほか、単調な order）。`event-chain.ts` が replay した journal と対応させ（run / attempt / record / seq / source / journal seq）、JOURNAL_REPLAY_CONFIRMED を加える。8つの不変条件を検査する。
- Signal 0: HS-01 の handle は PROBE_ONLY。SIGTERM / SIGKILL は system call の前に拒否。signal 0 は自分の group だけ、最大 `HS01_MAX_GROUP_PROBES`（4）回、release の後は呼ばない。ESRCH だけが GONE（EPERM は PRESENT_OR_REUSED、他は UNKNOWN）。PID を受け取る公開 API は無い（静的に検査）。
- Evidence: `assessRealOsEvidenceAuthenticity` が、データの13条件に加えて、live の binding trace・COMPLETE の chain・自己申告の値と binding の観測の一致・A04 の主張・cwd・REAL operations を要求する。この Scope では INJECTED なので常に NOT_VERIFIED、発行は常に REFUSED。
- 次の Gate に残る判断: D-HS01-1（Scope の承認）、D-HS01-3'（REAL_OPERATIONS を HS-01 の経路だけへ公開する差分の監査）、D-HS01-4（Environment の required reviewer の確認）、D-HS01-5（REAL_OS_VERIFIED の発行の Gate）、D-HS01-6（A04(b) を HS-01 で NOT_PROVEN のまま受け入れ、group の形成を HS-02 系へ分けるか）。

## 13. HS-01 Real OS Wiring Preparation（2026-11-06、Human Decision `ACCEPTED_WITH_CONDITIONS` on `378415d`、Authorization は `TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY` のまま）
### 13.1 実施したもの（code only）
- WP1 Trusted Intent Source: `issueHs01IntentCapability(run, uid)`（`src/os-process-binding.ts`）。live の `DurableOwnershipJournal`（private field の brand、durable、broken でない）、固定の run（runId・session・`<root>/runs/<runId>/process-ownership.jsonl`）にだけ発行する。起動の直前に journal の file を読み戻して replay し、最後の durable な行が、この session / run の `/usr/bin/true` の START_INTENT で、その record に後の event が無いことを確かめる（append は fsync の後にだけ true を返す）。intent は行の digest と一緒に START_INTENT_BOUND に記録する。REAL の operations では capability だけを受け付け、呼び出し側の関数は fake の operations のときだけ（`CALLER_FUNCTION` として記録、Evidence では `intent_source_not_trusted`）。event chain は capability の run id と intent の行の digest を journal と照合する。
- WP3 Execution Authorization（データの検査、常に REFUSED）: Human Decision・scope・commit・HS-01 だけ・GitHub Actions の run identity（run id / attempt / workflow / event / runner / repository / sha = 実行 commit）・Environment の required reviewer の人間の記録・固定の command / cwd（= 承認した root）/ 環境変数・Production Flags・Trusted Intent Source（`JOURNAL_CAPABILITY`）。
- WP4 CI: `verify.yml` と `os-lifecycle-harness.yml` は不変（`if: false`、拒否の step だけ、secrets・inputs なし）。未認可では起動の要求は0件。
### 13.2 BLOCKED（Policy 上の矛盾）
- WP2 Real OS Wiring（HS-01 の経路を `REAL_OPERATIONS` に接続する code）は、現在の policy の denied `real_os_binding_wiring`（と `real_os_binding_execution_enablement`）に当たる。常に REFUSED にする接続でも「接続」であり、禁止項目の削除・緩和にあたる。今回の指示には新しい Human Decision の名前が無く、承認を自分で作らないため、policy の移行も接続もしていない。`REAL_OPERATIONS` は今も export されず、HS-01 の primitive を REAL で作る code は存在しない（静的に検査）。
### 13.3 最終 Proposal（2段、または同時の監査）
| Gate | Human Decision（案） | Scope（案） | 変更の内容 |
|---|---|---|---|
| A | `B2_HS01_REAL_OS_WIRING_SOURCE_ONLY_AUTHORIZED` | `TASK_B_B2_HS01_REAL_OS_WIRING_SOURCE_ONLY` | denied の `real_os_binding_wiring` を「HS-01 の接続の source だけ」に限って許可し、他は全て維持。binding の中に1つの関数（例 `prepareHs01RealPrimitive(contract, capability, authorization)`）を置き、`createHs01ProcessPrimitive(REAL_OPERATIONS, …)` を呼ぶのはそこだけ。実行の有効化の定数は false のまま（常に REFUSED）。静的検査で REAL_OPERATIONS の参照箇所を固定する。 |
| B | `B2_HS01_REAL_OS_EXECUTION_AUTHORIZED` | `TASK_B_B2_LIMITED_OS_HS01_EXECUTION_ONLY` | 実行の定数を true にする監査済みの commit、`os-lifecycle-harness.yml` の `if: false` を外して SHA 固定の checkout（`persist-credentials: false`）・setup-node（cache なし）・`npm ci --ignore-scripts`・HS-01 の entry の1 step。Environment の required reviewer を人間が確認して記録。1回だけ実行。 |
| C | `B2_HS01_REAL_OS_VERIFIED_ISSUANCE_AUTHORIZED`（任意） | — | 実行の結果を見てから REAL_OS_VERIFIED の発行を判断（D-HS01-5）。 |
- 速さを優先するなら、A と B の差分を1回の独立監査でまとめて判断できる（commit は分け、A の commit 単体でも常に REFUSED であること）。
- 引き続き禁止: HS-02〜08、SIGTERM / SIGKILL、fork / grandchild、Controller Crash、limactl / VM、network / AWS、production execution、REAL_OS_VERIFIED の発行（C まで）、PR merge。
- 残る BLOCKER: `real_operations_wiring`（Gate A）。NOT_PROVEN: 実 OS での cwd の適用、A04(b)、TOCTOU、network の遮断、Environment の required reviewer（Gate B の前に人間が確認）。

## 14. HS-01 Real OS Wiring Gate A（2026-11-06、Human Decision `B2_HS01_REAL_OS_WIRING_SOURCE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_HS01_REAL_OS_WIRING_SOURCE_ONLY`、basis `5296bc6`、source only）
### 14.1 実施したもの
- WP0 Authorization Migration: 旧 policy を固定（`tools/prep/fixtures/b2-hs01-real-os-safety-closure-prep-policy.json`、SHA-256 `275f5209…61a3`）。denied 52件から `real_os_binding_wiring` だけを外し、allowed `real_os_binding_wiring_source_only` に限定した。`real_os_primitive_release` を denied に追加した（52件。2026-11-06 の HS-01 Execution Entry の batch で「53件」の誤記を訂正）。実行の項目（`child_process_spawn`・`os_process_binding_execution`・`actual_os_process_lifecycle_testing`・`actual_process_signal_delivery`・`actual_signal_zero_probe`・`real_os_binding_execution_enablement`・`ci_real_os_job_execution`・`real_os_verified_evidence_issuance`）は denied のまま。Production Flags は false、`TRUSTED_HUMAN_AUTHORIZATION_KEYS = []`。commit `f02a89c`。
- WP1 Trusted journal identity（P1）: `issueHs01IntentCapability(journal)` は journal の object だけを受け取る（呼び出し側の directory・path は受け取らない）。`DurableOwnershipJournal.readBack()`（引数なし）が自分の file を `O_NOFOLLOW` で開き、読む前と後の fstat、path の lstat で device / inode を確かめ、bytes・行数・最後の digest を journal の最新の状態と比べる。capability は発行時の device / inode / session / runId を持ち、起動の直前に同じであることを求める。SHA の chain は整合の検査で、認証としては扱わない。
- WP2 Closed journal（P1）: close / broken の journal には capability を発行しない。発行の後に close / broken / append の失敗が起きれば起動しない（`no_durable_intent`、`requestStart` は options を作る前に `journal_not_writable` を再確認する）。
- WP3 Source-only REAL wiring: `prepareHs01RealPrimitive(contract, capability)`。capability（live・readBack・identity）と contract（実の読み取りだけの directory の検査）を確かめ、HS-01 の primitive を内部で作り、外に出さない。返すのは凍結したデータの report（`status: 'REFUSED'`、`rule: 'gate_a_source_only'`、`startRequests: 0`、wiring の各検査の結果）だけで、primitive・trace・関数は含まない。
  - 静的な遮断: primitive は `HS01_GATE_A_OPERATIONS` で作る。その `startChild` / `signalGroup` は throw だけで、`inspectDirectory` だけが `REAL_OPERATIONS.inspectDirectory` に委ねる。`REAL_OPERATIONS` の参照は5か所（定義・provenance の比較2・汎用の既定値・Gate A の inspectDirectory）。`.startChild` / `.signalGroup` への参照は無い（`boundary.test.ts` で固定）。`REAL_OPERATIONS`・`HS01_GATE_A_OPERATIONS`・`prepareHs01RealPrimitive` は package の entry から export しない。
  - 動的な遮断: `requestStart` を呼ばない。provenance / trace を登録しない。capability を消費しない（同じ capability で fake の operations の起動が1回できることを陽性の対照で確認）。journal に書かない。
- WP4: `prepareRealOsHs01Execution` / `runRealOsLifecycleHarness` / 発行は常に REFUSED。`os-lifecycle-harness.yml` は `if: false` のまま（SHA `6db8c0ab…`）。`verify.yml` は byte で不変（SHA `162c1d5a…`）。CI identity と Environment Protection の文字列は自己申告のデータとして扱う。
### 14.2 検証
- `npm test` 775件、全て PASS（766件 → 772件（Commit 1）→ 775件）。変異: WP1/WP2 の単独の変異19件と組み合わせの7件、WP3 の14件。WP3 は全て検出した。WP1/WP2 の単独の変異のうち生き残ったものは、別の独立の検査が同じ条件を拒否する（多層）。各層を同時に外した組み合わせの変異は全て検出した。W1b・W1g・W1h の扱いは harness §16。
### 14.3 Gate B の準備状況
- Gate B（`B2_HS01_REAL_OS_EXECUTION_AUTHORIZED`）で要る差分: `HS01_GATE_A_OPERATIONS` を実の start（HS-01 の経路だけ）に置き換え、`prepareHs01RealPrimitive` が1回だけ起動する。実行の有効化の定数、`os-lifecycle-harness.yml` の有効化、Environment の required reviewer の人間の確認。いずれもこの Gate では未実施（NOT_RUN）。
- NOT_PROVEN のまま: 実 OS での cwd の適用、A04(b)、TOCTOU、network の遮断、Environment の required reviewer。
- 既存の残る注意: 汎用の `createNodeProcessPrimitive()` は既定で `REAL_OPERATIONS` を使う（前の batch からの既存の設計、src から参照されず entry から export されない、静的に検査）。Gate A では変えていない。

## 15. HS-01 Execution Entry（2026-11-06、Human Decision `B2_HS01_EXECUTION_ENTRY_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY`、basis `74d1636`、CI `42194032600`、code only）
### 15.1 実施したもの
- WP1 Authorization Migration: 旧 policy を byte で固定（`tools/prep/fixtures/b2-hs01-real-os-wiring-source-only-prep-policy.json`、SHA-256 `0fffdf98…e903`）。denied の52件は順序もそのまま全て維持し、`repository_settings_change` を追加した（53件）。allowed の新しい項目は `hs01_execution_entry_code_only`・`trusted_execution_context_verification`・`real_os_evidence_pipeline_code_only` の3件。Production Flags は false、`TRUSTED_HUMAN_AUTHORIZATION_KEYS = []`。
- WP2 Entry: `test/os-lifecycle-harness/hs01-entry.ts` の `runHs01ExecutionEntry`。preflight（context、policy、flags、rejection monitor、root、executable の identity）、registry の run と durable journal、provider（journal と cwd の contract を渡す）、起動前の provenance の確認（HS01、INJECTED、未使用の trace）、起動の直前の executable の再確認、`ProcessOwnershipRegistry(1)` での1回の起動の監督、settle、`readBack()` による journal の読み戻し、cleanup の監査、event chain、candidate、評価、発行（常に REFUSED）、run の close。command・limits・環境変数・cwd・process の数は entry が `HS01_EXECUTION_CONTRACT` から自分で決め、呼び出し側からは受け取らない。
  - `REAL_OS` mode は、純粋な検査（context・policy・flags）の直後に無条件で REFUSED（`real_os_execution_not_authorized_in_this_scope`・`real_primitive_release_denied`）。probe・registry・provider・start に到達しない。これを変える flag・定数・入力は無い。
  - `SYNTHETIC_INJECTED_OPERATIONS` mode は、同じ検査を Gate B の提案の contract に対して行い、fake の operations で1回だけ走る。
- WP3 Trusted Execution Context: `test/os-lifecycle-harness/execution-context.ts` の `verifyHs01ExecutionContext`。3つの独立した source を突き合わせる。
  - runner の環境変数。許可した11個の key だけを受け取り、他の key が1つでもあれば `env_not_allowlisted`（環境変数全体は受け取らない）。
  - checkout。`.git/HEAD` の detached commit と `prep-policy.json` の bytes（policy digest）。
  - GitHub REST の応答。environment の `protection_rules`（required reviewer の rule）と、この run の deployment review（approved）。
  - Human Authorization は workflow の input ではなく、environment-scoped variable `PHANTOM_HS01_AUTHORIZATION`（JSON）。保護された environment の job は、reviewer の承認の後にだけそれを受け取る。
  - 照合: GITHUB_SHA = HEAD = `reviewedCommitSha`、policy digest = `policySha256`、run attempt 1、workflow ref、event、job、github-hosted runner、固定の command と limits。
  - この module は I/O をしない。値を読む CI の glue は Gate B の差分。
- WP4 Evidence Pipeline: `buildHs01EvidenceCandidate` は、verified context、binding の trace（event chain）、supervisor の結果、journal の読み戻しから candidate を作る。入れるもの: provenance、journal の replay、chain、exit / close / reap、group probe、cleanup、recovery（registry の再構成）、digest、NOT_PROVEN の制約。
  - INJECTED の run は candidate 自身が synthetic と名乗る（`environmentKind: 'SYNTHETIC_INJECTED_OPERATIONS'`、binding kind、`SYNTHETIC_INJECTED_OPERATIONS_NOT_REAL_OS`）。そのため REAL_OS の contract を満たさない。
  - A04(b) は live の probe が PRESENT でなければ `A04_GROUP_FORMATION_NOT_PROVEN` のまま。
- WP5: `verify.yml` は byte で不変、`os-lifecycle-harness.yml` は不変（`if: false`）。src（binding を含む）は変更していない。
### 15.2 実行到達性の監査
- `REAL_OS` の branch は無条件に return する。その前に I/O・provider・start が無いことを静的に確認し、REFUSED・probe 0・provider 0・start 0 を動的に確認した。
- harness は binding の factory を import できない（既存の boundary の規則）。binding は実の primitive を返さない（Gate A の `prepareHs01RealPrimitive` はデータだけを返し、`HS01_GATE_A_OPERATIONS` は throw するだけ）。`REAL_OPERATIONS` は export されていない。
- 汎用の `createNodeProcessPrimitive()` は既定で REAL を使う（前の batch からの既存の設計）が、src・package の entry・harness から参照されず、試験は全て fake の operations を渡す。
### 15.3 Gate B（`B2_HS01_REAL_OS_EXECUTION_AUTHORIZED`）の実行認可に必要な条件
- BLOCKER `environment_required_reviewer_unavailable`: GitHub の文書によると、Free・Pro・Team の plan では wait timer や required reviewer などの deployment protection rule は public repository でしか使えない（[Managing environments for deployment](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-deployments/managing-environments-for-deployment)）。現在の private repository では、required reviewer は使えない可能性が高い。network_access が denied のため、実際の repository 設定は確認していない（NOT_RUN）。人間による確認が必要。
  - 確認の例: GitHub の Settings → Environments → `phantom-os-lifecycle-hs01`。または `gh api repos/nobu-13/phantom-repro/environments/phantom-os-lifecycle-hs01 --jq .protection_rules`。
  - 解消の選択肢: repository を public にする（OSS 化の計画と一致。ただし公開前に B1 の Evidence と履歴の確認が要る）、または Enterprise の plan。保護が無いまま workflow を有効にしない。
- Gate B の差分（監査の対象）:
  - (a) HS-01 実行の scope への policy の移行
  - (b) binding: HS-01 の entry にだけ REAL の primitive を渡す1つの関数（`real_os_primitive_release`・`child_process_spawn`・`os_process_binding_execution`・`actual_signal_zero_probe` の許可が要る）
  - (c) `hs01-entry.ts` の REAL branch を「synthetic と同じ検査 + provenance REAL の要求」に置き換える
  - (d) CI の glue: 許可した key だけの環境変数、`.git/HEAD`、`prep-policy.json`、2つの GitHub API の GET（job に `permissions: actions: read` が要る）、runner の identity、`os-clock-timer.ts` の timer
  - (e) workflow: `if: false` を外し、SHA 固定の checkout（`persist-credentials: false`）、setup-node（cache なし）、`npm ci --ignore-scripts`、1 step、`env: PHANTOM_HS01_AUTHORIZATION: ${{ vars.PHANTOM_HS01_AUTHORIZATION }}`
  - (f) 監査の後に、人間が environment variable に Authorization の JSON（`reviewedCommitSha`・`policySha256` を含む）を設定する
- NOT_PROVEN のまま: 実 OS での cwd の適用、A04(b)、executable の path の TOCTOU、network の遮断（主張しない）、timer の provenance、runner と GitHub API の値は署名された証拠ではないこと。

## 16. HS-01 Remote CI Failure & Preflight Closure（Human Decision `CHANGES_REQUIRED` on `cc2839c`、CI `42202156024` FAILURE、Authorization は `TASK_B_B2_HS01_EXECUTION_ENTRY_CODE_ONLY` のまま）
### 16.1 CI の失敗（WP1）
- Root cause: 試験の fixture `eRootProbe()` が、root の期待する所有者として `fs.statSync(os.tmpdir()).uid`（OS の tmpdir の所有者）を返していた。
  - macOS の tmpdir（`/var/folders/...`）は実行ユーザーの所有なので通った。
  - Ubuntu の `/tmp` は root（uid 0）の所有で、mkdtemp の test root は実行ユーザーの所有なので、`root_not_owner` で REFUSED になった。その結果、E2E・不一致・evidence の記録の3件が失敗した。
- 再現: tmpdir の所有者を 0 に置き換えると、ローカルでも同じ3件が失敗した（28 PASS / 3 FAIL）。
- 修正: 実行 process の uid（`process.getuid()`、POSIX）を使う。期待値も同じ uid にした。root 所有権の検査本体（`isolation.ts` の `st.uid !== uid`）は変えていない。他の所有者（uid + 1、uid 0）の root が REFUSED になる負の試験を2件追加した。
### 16.2 CWD preflight（WP2）: BLOCKED
- 現状: provider が承認 root と異なる contract で binding の primitive を作った場合、起動の前には検出できない。起動の後の Evidence の評価（`cwd_not_approved_root`）でだけ検出される。
- 理由: 起動の前の HS-01 primitive の trace は空で、binding はその contract を外に示さない。harness は binding の factory を呼べない（boundary の規則。緩めることは禁止）。provider が申告する値は根拠にできない。
- そのため、test-only の変更では、承認 root・binding の contract・root の identity・start options の cwd の一致を起動の前に保証できない。`src/os-process-binding.ts` の変更が要り、現在の scope の allowed にはその項目が無い。policy を広げず、実装は BLOCKED とした。
- 最小の変更案（承認が必要。案: allowed `hs01_binding_cwd_contract_attestation_source_change`）:
  1. binding: `createHs01ProcessPrimitive` が primitive を作るときに、最初の trace event として `CWD_CONTRACT_BOUND { cwd: c.path, dev, ino, uid }` を記録する。値は作成時の root の identity で、起動の直前の再確認と同じ値。start options の `cwd: this.#contract.path` は今のまま。約5行。
  2. `hs01-entry.ts`: 起動の前の確認を「trace の event が `CWD_CONTRACT_BOUND` の1件だけ」にする。その `cwd` が承認 root と等しく、`dev` / `ino` が entry 自身の root の検査（`RootProbe` に dev / ino を追加）と等しいことを求める。違えば `cwd_contract_mismatch` で REFUSED、起動要求0件。
  3. `event-chain.ts`: `CWD_CONTRACT_BOUND` を chain に含め、`CHILD_CWD_CONFIGURED` の cwd との一致を不変条件に加える。既存の event の列の期待値の変更（報告）が要る。
  4. `boundary.test.ts`: event の記録が binding の `c` から作られること、start options の cwd が `this.#contract.path` だけであることを静的に検査する。
- 実 OS で cwd が適用されたことは、この変更の後も NOT_PROVEN。
### 16.3 Human Review の境界（WP3）
- 厳しくした条件:
  - required reviewer の rule に `prevent_self_review: true` を必須にした（`environment_prevent_self_review_disabled`）。
  - dispatch した actor の承認は、prevent_self_review の値に関係なく拒否し、承認者として数えない（`environment_self_review_not_prevented`）。
  - 承認の応答は、この run の URL で取得したもの（`approvalsForRunId` = `GITHUB_RUN_ID`）だけを受け付ける（`environment_approval_other_run`）。
  - environment 名は、environment の応答と、数える承認の両方で一致を求める。
  - 承認のデータが無い、または不正な形の場合は REFUSED で、起動要求は0件。
- 既存の Human Authorization の条件は緩めていない。GitHub の Environment の設定は変更していない。
- 影響: `prevent_self_review` が有効だと、dispatch した本人は承認できない。Gate B では、dispatch する人とは別の reviewer（別の account または collaborator）が必要になる。

## 17. HS-01 CWD & Primitive Identity Preflight Closure（2026-11-06、Human Decision `B2_HS01_CWD_PREFLIGHT_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_HS01_CWD_PREFLIGHT_CODE_ONLY`、basis `9be4aaf`、CI `42208938025`、code only）
§16.2 の BLOCKED を、承認された最小の source の変更で閉じた。
### 17.1 実施したもの
- WP0 Authorization: 旧 policy を byte で固定した（`tools/prep/fixtures/b2-hs01-execution-entry-code-only-prep-policy.json`、SHA-256 `f9700b76…4ab3b4`）。denied の53件は順序もそのまま全て維持した。allowed の新しい項目は `hs01_binding_cwd_contract_attestation_source_change`・`hs01_primitive_trace_pairing_preflight`・`hs01_event_chain_cwd_contract_update` の3件。prep の自己試験は102件。
- WP1 Binding（`src/os-process-binding.ts`、約15行）:
  - `createHs01ProcessPrimitive` は primitive を作る前に、検査済みの contract `c` と directory の identity から、最初の trace event `CWD_CONTRACT_BOUND { cwd, dev, ino, uid }` を1回だけ記録する。作成時点の binding の記録で、OS が適用した証明ではない。
  - 読み取りだけの `bindingTracePairsWith(trace, primitive)` を追加した。`bindingProvenanceOf(primitive)` と trace の provenance が同じ record（factory HS01・primitive id・operations）のときだけ true。
  - factory の引数、REAL_OPERATIONS、signal の権限、start options（`cwd: this.#contract.path`）は変えていない。
- Event chain: `CWD_CONTRACT_BOUND` が1件だけで order 1 にあり、`CHILD_CWD_CONFIGURED` の cwd がその cwd と等しいことを不変条件に加えた（`cwd_contract_not_bound` / `cwd_contract_mismatch`、RECOVERY_REQUIRED）。chain の event の列の先頭に1件増える。
- WP2 / WP3 Entry（`hs01-entry.ts`）: supervisor の前に次を順に検査する。違いがあれば REFUSED で、起動要求は0件。
  1. trace は binding の発行で、HS01・INJECTED、event は作成時の記録1件だけ（`primitive_provenance_mismatch`）
  2. primitive と trace の対応（`primitive_trace_pairing_failed`）
  3. 記録が `CWD_CONTRACT_BOUND`・order 1・同じ primitive id であること（`cwd_contract_not_bound`）
  4. cwd = 承認 root（`cwd_contract_mismatch`）
  5. entry 自身の root の検査が provider の前後で同じこと（`root_replaced_during_provider`）。検査できなければ `root_identity_unverifiable`
  6. binding の dev / ino / uid = entry の検査、かつ uid = 実行の uid（`root_identity_mismatch`）
  - entry の検査には `RootProbe.identity`（任意の method、無ければ REFUSED）を使い、provider の operations には依存しない。
- WP4: `runHs01ExecutionEntry(REAL_OS)` は無条件の REFUSED のまま。Gate A の start / signal の遮断、REAL_OPERATIONS の非公開、2つの workflow（byte で不変）、REAL_OS_VERIFIED の発行 REFUSED も維持した。
### 17.2 残るもの
- NOT_PROVEN: 実 OS での cwd の適用、executable と root の path の TOCTOU（entry の最後の検査と binding の起動の直前の再確認の間、および exec の間）、A04(b)、timer の出所、runner と API の値に署名がないこと。
- BLOCKER（code の外）: Environment の required reviewer の実設定（private repository では使えない可能性、提案 §15.3）。`prevent_self_review` を必須にしたので、dispatch する人とは別の reviewer が必要になる。
