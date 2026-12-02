# B2-P1 Authorization Proposal（提案。承認ではない）

- Date: 2026-11-05
- 状態: `PROPOSAL_FOR_INDEPENDENT_HUMAN_REVIEW`。この文書はAuthorizationを与えない。Kiroは自分で承認を作らない。
- 更新（2026-11-05）: Human Decision `B2_P1A_AUTHORIZATION_PROPOSAL_ACCEPTED_WITH_AMENDMENT`、Authorization `HD_B2P_14A_AUTHORIZED_POLICY_MIGRATION_ONLY`。付録Aのとおり `prep-policy.json`・`tools/prep/check.mjs`・`tools/prep/check.test.mjs` と B2 Entryの試験の向き直し（§3.1）を、実装とは別のcommitで移行した（basis `7c6cfe31eeb71e2848f183d6ddaf6c36d83d390d`、date 2026-11-05）。Amendment: run全体のAdmissionの拒否ではRunRecordを生成せず、Private AdmissionDecisionに記録する（b2-p0 §3.2.3・§3.2.5）。**B2-P1aの製品codeの実装はまだ承認されていない**（Remote Independent AuditのPASSと次のHuman Gateの後だけ）。
- 更新（2026-11-05、B2 Real Execution Readiness）: Human Decision `B2_P1C_OFFLINE_ACCEPTED_WITH_CONDITIONS`＋`B2_REAL_EXECUTION_READINESS_CODE_ONLY_AUTHORIZED`、Authorization `TASK_B_B2_REAL_READINESS_CODE_ONLY`（basis `e34e282`）。Authorizationの移行だけの独立したcommitの後に実装した（§10）。B2-P1cのAuthorizationは固定SHA-256のfixture（`tools/prep/fixtures/b2-p1c-offline-backend-prep-policy.json`）として退役。
- 更新（2026-11-05、B2-P1c）: Human Decision `B2_P1BD_OFFLINE_ACCEPTED_WITH_CONDITIONS`＋`HD_B2P_17_APPROVED`＋`B2_P1C_OFFLINE_IMPLEMENTATION_AUTHORIZED`、Authorization `TASK_B_B2_P1C_OFFLINE_BACKEND_ONLY`（basis `2853fff`）。Authorizationの移行だけの独立したcommit（`chore: migrate authorization to B2-P1c offline backend scope`）の後に実装した（§9）。B2-P1b＋P1dのAuthorizationは固定SHA-256のfixture（`tools/prep/fixtures/b2-p1bd-offline-prep-policy.json`）として保全し、退役として記録するだけ。
- 更新（2026-11-05、B2-P1b＋P1d）: B2-P1aは実装（`a122a48`）とFinal Audit Fixes（`dc35f25`）の後に Human Decision `B2_P1A_ACCEPTED`。B2-P1b＋P1dは Human Decision `B2_P1BD_OFFLINE_IMPLEMENTATION_AUTHORIZED`、Authorization `TASK_B_B2_P1BD_OFFLINE_ONLY`（basis `dc35f25`、2026-11-05）で、Authorizationの移行だけの独立したcommit（`chore: migrate authorization to B2-P1b + P1d offline scope`）の後に実装した（§8）。B2-P1aのAuthorizationは固定SHA-256のfixture（`tools/prep/fixtures/b2-p1a-runner-policy-prep-policy.json`）として保全し、checkerは「退役」として記録するだけで、再び有効にしない。B2-P1cは未承認。
- 根拠: Human Decision `B2_P0_ACCEPTED_WITH_AMENDMENTS`（reviewed commit `add7cab242d95d2f2cac7ef3988afcf1d420cd50`）、Authorization `B2_P1_AUTHORIZATION_PREP_ONLY`。設計は `b2-p0-design-closure.md`（Final Amendment済み）。
- HD-B2P-14（B2-P1の実装の承認）= **未承認**。現在の `prep-policy.json`（phase `task-b-b2-entry-closure`、scope `TASK_B_B2_ENTRY_CLOSURE_ONLY`）は変更しない。その `implementationDenied` は `b2_product_implementation`・`runner_agent` を含むので、**現在のpolicyのままではB2-P1のどの部分も実装できない**。

## 1. B2-P1の分割
B2-P1（host ↔ VM）を、危険の小さい順に4つに分ける。各単位は別のHuman Authorizationの後だけ始める。

| 単位 | 内容 | 使うもの | 使わないもの |
|---|---|---|---|
| **B2-P1a**（最初に提案） | Runner Policyの型・versionとdigest、Admission Estimate、Run Deadlineの判定（純粋な関数）、Resource Policyの不変条件、methodIdの一致のpreflight、統計（通常の中央値）、私的な理由の閉じた語彙、単体試験 | TypeScriptの純粋な関数、Task Aの公開の検証関数（読むだけ） | VM・Lima・network・child process・時計・timer・filesystemへの書き込み |
| B2-P1b | Controllerの状態機械（design.md §7.1）と write-ahead run ledger の形式。VMのbackendは偽のinterfaceで差し替える | 一時directoryだけのfile I/O（試験） | VM・network |
| B2-P1c | Lima / VZのVM backend adapter（FRESH_VM_PER_TRIAL、作成・削除の確認、VM overheadの区間の記録） | Lima（実機） | 実行単位の中の作業（B2-P2） |
| B2-P1d | 製品のNode.js pinの照合（取得済みのassetのSHA-256・ELF・版、OI-01のS-Cの実行時の部分） | host上のfileの読み取り | network（取得はpinの更新の手順だけ） |

この提案で承認を求めるのは **B2-P1aだけ**。B2-P1b〜dは、それぞれ別の提案と独立したHuman Reviewの対象にする。

## 2. B2-P1aの範囲

### 2.1 実装するもの（Network・VMなし）
| module（案） | 内容 | 設計の出典 |
|---|---|---|
| `policy` | Private Runner Policyの型（閉じたfield、未知のfieldを拒否）、`policyVersion`（閉じた集合）、canonical JSONのSHA-256によるdigest | b2-p0 §3.1・§3.2.1、HD-B2P-04 |
| `admission` | `trialBound`・`scenarioBound`・`admissionEstimate` の計算と、Admissionの判定。出力はPrivate **AdmissionDecision**（`ADMISSION_REJECTED`、閉じた理由、policyVersion・policyDigest、admissionEstimate、runBudget）。拒否ではRunRecordを生成しない | §3.2.2・§3.2.3 |
| `deadline` | Run Deadlineの判定（入力は単調時計の値の数値。`START_TRIAL` / `DO_NOT_START` / `STOP_RUNNING_TARGET` などの閉じた出力。時計そのものは読まない） | §3.2.4・§3.2.5 |
| `trial-outcome` | 試行の結果の区別（開始した試行のTIMEOUTの `timeoutScope`、`NOT_STARTED_RUN_DEADLINE`、`STOPPED_BEFORE_TARGET_RUN_DEADLINE`）と、RunRecordを作るかどうかの判定 | §3.2.5 |
| `resource-invariant` | T-Bの不変条件 `memory.max ≥ diskLimit + workingMemory`（T-Aの式も比較用に）、`RESOURCE_POLICY_INCONSISTENT` | §5.3 |
| `method-consistency` | RuntimeProfileとReproContractを、Task Aの `validateRuntimeProfile`・`validateReproContract` で先に検査し、`methodId = node-external-file-access-trace/v1` の一致を確かめる（`ENGAGEMENT_METHOD_MISMATCH`） | §2.3、HD-B2P-02 |
| `statistics` | 通常の中央値・最大・p90（件数が足りなければ `NOT_ESTABLISHED`） | §4.2・§7 |
| `reasons` | 私的なExecutionEvidenceの閉じた語彙（Task Aの理由コードとは別。Task Aの登録簿は変えない） | §3.2.5・§8・design.md §9.4 |

### 2.2 B2-P1aで扱わないもの
VMの作成・削除、Limaの呼び出し、network、child process、strace、実行単位、Runner Agent、engagement extractor、RunRecordの取得、materialization、run ledgerのfile I/O、状態機械のI/O、Node.jsの取得、Measured Verification。

## 3. 許可対象file（提案）
| path | 変更 | 条件 |
|---|---|---|
| `packages/runner-controller/package.json`・`tsconfig.json`・`README.md` | 新規 | 外部の依存を追加しない（`@phantom-repro/verifier-core` のworkspaceの参照と、既存のdevDependencyだけ） |
| `packages/runner-controller/src/**/*.ts` | 新規 | §2.1のmoduleだけ |
| `packages/runner-controller/test/**/*.test.ts` | 新規 | 合成の入力だけ。network・VM・実時間の待ちなし |
| root `package.json` | `workspaces` に `packages/runner-controller` を追加。`test` と `typecheck` のscriptに新しいpackageを加える | GitHub Actionsのworkflowを変えずに、既存のCIの手順（`npm test`・`npm run typecheck`）が新しい試験を実行する |
| `package-lock.json` | workspaceの参照のentryだけ | 外部のpackageが1つでも増えたら停止。lockfileの生成は依存の操作なので、人間が実行するか、明示の承認の後に `--offline --ignore-scripts` で行い、差分がworkspaceのentryだけであることを確かめる |
| `.kiro/specs/02-isolated-runner-evidence/{tasks.md,design.md}`、`docs/development/kiro-usage-evidence.md` | 追記 | 実装の記録と追跡だけ |

### 3.1 Authorizationの記録の変更（実装とは別のcommit、独立したreview）
`prep-policy.json` と、それを固定して検査する `tools/prep/check.mjs`・`tools/prep/check.test.mjs` は承認の記録そのもの（Verifier・契約に相当する）。実装と同じcommitで変えない。人間が付録Aの内容を承認した後に、その内容どおりに変える別のcommitを作り、独立したreviewを受ける。

phaseが変わると、B2 Entryのharnessと試験が現在のphaseを前提にしている箇所が失敗する（事実）:
- `tools/b2-entry/lib/authorization.mjs` の `checkScope` はphase `task-b-b2-entry-closure` との完全一致を要求する → harness（`bootstrap-node.sh`・`run-entry-probes.sh`）は新しいphaseでは `PHASE_NOT_B2_ENTRY_CLOSURE` で止まる。これは望ましい（B2 Entryのprobeは閉じたphaseの道具になる）。
- `tools/b2-entry/test/harness.test.mjs` の EC-ACC-19（live policyが `SCOPE_OK`）と EC-ACC-24（live policyの `implementationAllowed` に `b2_entry_acceptance_tests`）、`tools/b2-entry/test/evidence.test.mjs` のlive policyの検査（`implementationDenied` に `b2_product_implementation` を要求する。付録Aではこれを `b2_product_implementation_beyond_p1a` に替えるので、この検査も失敗する）。
- 対応の案（同じAuthorizationの記録のcommitで行う）: これらの試験を、B2 Entry Closureのauthorizationの**凍結した写し**（現在の `prep-policy.json` と同じ内容）に対して `SCOPE_OK` を確かめる形に変え、live policyについては「B2 Entryのscopeではない（harnessが止まる）」ことを確かめる。B2 Entryの試験の数と他のassertionは弱めない。このための `tools/b2-entry/test/` の変更は、付録Aの承認に含める。

## 4. 禁止対象file（提案）
- `packages/verifier-core/**`（Task A）
- `tools/b1/**`（B1）
- `tools/b2-entry/**`（§3.1の試験の向き直しを除く。harnessのcodeは変えない）
- `docs/evidence/**`、`docs/baseline/**`、`.phantom-private/**`
- `.kiroignore`、`.github/**`、`.kiro/steering/**`、`.kiro/settings/**`
- 未追跡のB1 Evidence（`docs/evidence/b1/b1-isolation-summary.{json,md}`）
- 許可対象の一覧に無い全てのfile

## 5. 受入試験（B2-P1a）
| ID | 受入 | 層 |
|---|---|---|
| B2P-ACC-03 | Admission: 範囲外のwall・grace、`admissionEstimate > runBudget`、試行0件、未設定・0以下・有限でないallowance、Policyの版・digestの欠落を拒否し、RunRecordを生成せず、AdmissionDecision（`ADMISSION_REJECTED`、閉じた理由、policyVersion・policyDigest、admissionEstimate、runBudget）を返す | U |
| B2P-ACC-06 | 統計: 通常の中央値（2件・3件・4件・空・有限でない値）、p90の件数不足は `NOT_ESTABLISHED` | U |
| B2P-ACC-08 | Run Deadline: 偽の単調時計の値で、期限の前後・試行の境界・実行中の超過に対して閉じた出力を返し、`CANCELLED` を使わない | U |
| B2P-ACC-09 | 試行の結果: 開始した試行のTIMEOUTはRunRecordを作る（`TRIAL_WALL` / `RUN_DEADLINE`）、始めなかった試行・開始前に止めた試行は作らない、run全体のAdmissionの拒否はRunRecordを作らずAdmissionDecisionだけを返す。始めなかった試行がある入力・RunRecordが欠けた入力をTask AのgateがPASSにしないことを、Task Aの公開の関数と合成の入力で確かめる | U・I |
| B2P-ACC-10 | `vmOverhead` が `TRIAL` を含まない（区間の合計の規則、重なりの拒否） | U |
| B2P-ACC-20 | Resource Policyの不変条件: 測定の格子で b2-p0 §5.3 の表どおり許可・拒否。memory 128・disk 64・workingMemory 96 は拒否 | U |
| B2P-ACC-21 | 既定値の組み合わせ: 採用の記録（Human Gate、B2P-ACC-16・17）が無い組み合わせは「採用」の状態にならない（候補から自動で昇格しない） | U |
| B2P-ACC-35 | methodIdの不一致・未知の値・`available = false` との矛盾を、VMを作る前のAdmissionで `ENGAGEMENT_METHOD_MISMATCH` として拒否（RunRecordを作らない）。Task Aの検証関数を通らない入力は先に拒否 | U・I |
| （注）B2P-ACC-35 | Final Audit Fixes（`dc35f25`）: Task Aの検証関数を通らない入力は `ARTIFACT_VALIDATION_FAILED`、両方が通った後の不一致だけが `ENGAGEMENT_METHOD_MISMATCH`（同時に出ない）。診断は `preflightRules`。B2P-ACC-21: 採用の判定は常に `NOT_ADOPTED` / `NOT_VERIFIED`（真正性を検証できないため） | U・I |
| B2P-ACC-50 | 静的な境界: `src` は `node:child_process`・`node:net`・`node:http`・`node:https`・`node:http2`・`node:dgram`・`node:dns`・`node:tls`・`node:worker_threads`・`node:cluster`・`node:fs`（書き込み）を使わない。`Date.now`・`performance.now`・`process.hrtime`・`setTimeout`・`setInterval` を使わない（時計は入力）。importは `@phantom-repro/verifier-core` と `node:crypto` だけ | U（静的） |
| B2P-ACC-51 | Policyのdigestが決定的（fieldの順序に依存しない）で、未知のfield・未知の版を拒否 | U |
| B2P-ACC-52 | Task Aが変わっていない: `packages/verifier-core` の差分が無く、`npm test` のTask Aの試験が全てpass。Task AのartifactにTask Bのfieldが増えていない | U・I |

Regression（毎回）: `npm test`（Task A＋新しいpackage）、`npm run typecheck`、`npm run test:b1`、`npm run test:b2-entry`、`node tools/prep/check.mjs`、`node --test tools/prep/check.test.mjs`、`node tools/prep/ci.mjs`、`bash -n`（B2 Entryのscript）、`git diff --check`、Evidence Integrity（2つのhistory copyとtop-levelのSHA-256、`.phantom-private` の追跡0件）。

## 6. 停止条件
次のどれかが起きたら、その場で作業を止めて報告し、Human Reviewを待つ:
1. 禁止対象のfile・能力（VM・network・child process・時計・filesystemへの書き込み）が必要になった。
2. Task Aの変更が必要になった（例: Task Aの公開の関数が足りない）。
3. 外部のpackageの追加、またはlockfileにworkspace以外の差分が出た。
4. 設計の矛盾が見つかった（例: design.md §7.1の表でB2-P1aの判定を表せない、HD-B2P-15・17に関わる判断が要る）。
5. 範囲の中で直せないRegressionの失敗、またはprepの検査がpolicyを拒否した。
6. 私的な理由の語彙・Policyのfieldについて、設計に無い判断が要る。
7. Evidence Integrityの値が1つでも変わった。

## 7. 既存のprep-policyとの関係
- 現在のpolicy（`task-b-b2-entry-closure` / `TASK_B_B2_ENTRY_CLOSURE_ONLY`）は、B2 Entry Closureのharness・試験・追跡・Kiroの記録だけを許し、`b2_product_implementation`・`runner_agent` 等を禁じる。B2-P1aはB2の製品codeなので、このpolicyでは許されない。
- `tools/prep/check.mjs` はphaseごとにscope・basis・allowed・deniedの完全一致を固定している。新しいphaseには、checkerにそのphaseのauthorizationを加える変更（§3.1）が要る。
- B2-P1aのphaseになった後は、B2 Entryのprobeを実行できない（`checkScope` が止める）。B2 Entryの試験は凍結した写しに対して動き続ける（§3.1）。

## 付録A 提案するAuthorizationの記録（人間が承認するまで適用しない）
```json
{
  "schemaVersion": 1,
  "phase": "task-b-b2-p1a-runner-policy",
  "productImplementationAuthorized": true,
  "implementationAuthorizationScope": "TASK_B_B2_P1A_RUNNER_POLICY_ONLY",
  "implementationAuthorizationBasis": {
    "b2p0DesignCommit": "<HUMAN_APPROVED_B2_P0_COMMIT_SHA>",
    "authorizedBy": "human",
    "date": "<YYYY-MM-DD>"
  },
  "implementationAllowed": [
    "runner_policy_types",
    "admission_estimate",
    "run_deadline_decision",
    "trial_outcome_classification",
    "resource_policy_invariant",
    "engagement_method_consistency_preflight",
    "controller_statistics",
    "b2_p1a_unit_tests",
    "task_b_traceability",
    "kiro_development_evidence"
  ],
  "implementationDenied": [
    "runner_agent",
    "full_runner_execution_engine",
    "controller_state_machine_io",
    "run_ledger_io",
    "vm_lifecycle_backend",
    "lima_invocation",
    "network_access",
    "child_process_spawn",
    "node_runtime_download",
    "b2_entry_probe_execution",
    "production_target_execution",
    "real_user_project_execution",
    "candidate_generator",
    "automatic_phantom_generation",
    "engagement_extractor_implementation",
    "observation_extractor_registry_implementation",
    "runrecord_full_acquisition",
    "dependency_materialization_pipeline",
    "sharing",
    "ui",
    "aws",
    "github_integration_product_feature",
    "measured_pass",
    "measured_verification_enablement",
    "public_verification_summary_generation",
    "real_world_bug_e2e",
    "b2_product_implementation_beyond_p1a"
  ]
}
```
- `<...>` は人間が埋める。Kiroは埋めない。`minimumNodeMajor`・`newWorkspaceMcpServersAllowed`・`baselineSha256` は現在の値のまま。
- 反対意見: (a) B2 Entryの道具を閉じたphaseに置くと、B2 Entryの追加の実測ができなくなる。→ 追加の実測が要るなら、別のphaseとHuman Gateで扱う。(b) 純粋な関数だけのB2-P1aは、それ単体では製品の価値が小さい。→ 時間・資源・methodIdの規則を、VMを動かす前に試験で固定できる（境界をまたがない最小の単位）。

## 付録B Human Reviewで決めること
| ID | 内容 |
|---|---|
| HD-B2P-14 | B2-P1aの実装の承認（付録Aの内容、basisのcommit、日付） |
| HD-B2P-14a | Authorizationの記録の変更（`prep-policy.json`・`tools/prep/check.mjs`・`tools/prep/check.test.mjs`）と、B2 Entryの試験の凍結した写しへの向き直し（§3.1）を、実装の前の別のcommitで行うこと |
| HD-B2P-14b | `package-lock.json` を誰がどの手順で更新するか |
| HD-B2P-15 | 開始の前に期限で止めた試行の扱い（b2-p0 §3.2.5） |
| HD-B2P-16 | 既定値の資源の組み合わせ（B2-P1aでは判定の関数だけを作り、値は採用しない） |

## 8. B2-P1b＋P1d（Authorization `TASK_B_B2_P1BD_OFFLINE_ONLY`、実装済み・オフラインのみ）
- 許可（`prep-policy.json`）: `b2_p1a_code_reuse_and_fixes`・`controller_state_machine`・`write_ahead_run_ledger`・`test_tempdir_ledger_io`・`fake_vm_backend_interface`・`node_runtime_asset_offline_verification`・`b2_p1bd_synthetic_tests`・`task_b_design_alignment`・`task_b_traceability`・`kiro_development_evidence`。
- 禁止のまま: Lima / VZ（`lima_invocation`）、実VM（`vm_lifecycle_backend`）、network・download、Node.jsの実行（`node_runtime_execution`）、child process、Runner Agent、実target、試験用一時directory以外のledger I/O（`run_ledger_io_outside_test_tempdir`）、Measured Verification、実測Evidenceの生成・変更、B2-P1c以降（`b2_product_implementation_beyond_p1bd`）。
- 実装: `packages/runner-controller/src/{state-machine,ledger,ledger-store,controller,runtime-pin,runtime-asset-file}.ts`。HD-B2P-17は §7.1の表を変えずに解消（b2-p0 §11、design.md §16.7）。

| ID | 受入 | 層 | 結果（合成・オフライン） | 試験 |
|---|---|---|---|---|
| B2P-ACC-01（U） | 試行ごとに新しいVM、削除の確認の後にだけ次の試行、確認できなければ止まる | U | PASS（R = NOT_RUN） | `controller.test.ts`・`ledger.test.ts` |
| B2P-ACC-02（U） | Controllerのcrashの後、ledgerだけからVMを回収（再起動を模した新しいstore） | U | PASS（R = NOT_RUN） | `controller.test.ts`・`controller-file.test.ts` |
| B2P-ACC-04 | Run Deadlineで次の試行を始めず `NOT_STARTED_RUN_DEADLINE`（RunRecordなし） | U | PASS | `controller.test.ts` |
| B2P-ACC-07（U） | Node.js pin・SHASUMS・archive・ELF・版の不一致で使わない | U | PASS（実archive = NOT_RUN） | `runtime-pin.test.ts`・`runtime-asset.test.ts` |
| B2P-ACC-60 | 状態機械が design.md §7.1 の13状態・24遷移と完全一致、13×13 = 169組を列挙して表の外の145組を全て拒否 | U | PASS | `state-machine.test.ts` |
| B2P-ACC-61 | write-ahead: 作成の前にintent、削除の前にrequestがledgerに確定。並列度1、VMの再利用・二重回収の拒否 | U | PASS | `ledger.test.ts`・`controller.test.ts`（fake backendが呼び出しの時点でledgerを検査） |
| B2P-ACC-62 | 破損したledger（digest・chain・順序・canonical形式・未知の値）は `LEDGER_UNTRUSTED` で何もしない。途中で切れた最後の行は適用せず、回収で切り詰めて記録 | U | PASS | `ledger.test.ts`・`controller*.test.ts` |
| B2P-ACC-63 | 取消は `CANCELLED`、期限は `TIMEOUT`（混同しない）。同時ならTIMEOUTが優先（design.md §9.4） | U | PASS | `controller.test.ts` |
| B2P-ACC-64 | ledgerのfile I/Oは専用の一時directoryだけ（tmpdirの直下、prefix、symlinkの拒否、`O_NOFOLLOW`、0600） | U | PASS | `ledger-store.test.ts`・`boundary.test.ts` |
| B2P-ACC-65 | archiveの不正（SHA・gzip・tarのchecksum・終端・危険なpath・binaryの欠落・重複・非regular・名前の不一致・非AArch64） | U | PASS | `runtime-pin.test.ts` |
| B2P-ACC-66 | 未検証のruntimeは使わない（`verifyNodeRuntimeAsset` が発行した結果だけ、同じpin・同じRuntimeProfile）。不合格ならVMを作らない | U | PASS | `runtime-pin.test.ts`・`controller.test.ts` |
| B2P-ACC-67 | Controllerの中のAdmission: 拒否ではbackendを1回も呼ばず、試行の記録もRunRecordの判断も作らない | U | PASS | `controller.test.ts` |
| B2P-ACC-50（拡張） | 静的な境界: I/Oを使えるのは `ledger-store.ts`（`node:fs`・`node:os`・`node:path`）・`runtime-asset-file.ts`（`node:fs`・`node:path`、読むだけ）・`runtime-pin.ts`（`node:zlib`）だけ。他は B2-P1a の規則のまま | U（静的） | PASS | `boundary.test.ts` |

- 実装の判断（Human Reviewの対象）: (1) materializationはB2-P4bなので `materializing → ready` は資源を作らずに通る。(2) 取消で始めなかった試行は `NOT_STARTED_CANCELLED`（`NOT_DECIDED_IN_P1B`、design.md §7.1と b2-p0 §3.2.5 の衝突をB2-P4aへ）。(3) 試行ごとの準備の失敗（VMの作成の失敗など）のRunRecordは `NOT_DECIDED_IN_P1B`（b2-p0 §3.2.3のとおりB2-P4a）。(4) 試験のためだけに、Controllerは `runtimePin` を受け取る（省略時は承認済みのpin。src内で他に使う箇所が無いことを静的に検査）。→ **B2-P1cで撤去**（監査の条件）: 製品の入口からpinの差し替え口を除き、合成のpinは `src/testing/` の試験専用の入口だけにした（§9）。(5) backend・時計・storeの例外はcrashとして扱い、ledgerだけを真実とする。

## 9. B2-P1c（Authorization `TASK_B_B2_P1C_OFFLINE_BACKEND_ONLY`、実装済み・合成／オフラインのみ）
- 許可（`prep-policy.json`）: `b2_p1abd_code_reuse_and_fixes`・`runtime_pin_trust_boundary`・`private_ledger_store_implementation`・`test_tempdir_ledger_io`・`lima_backend_implementation`・`lima_command_builder`・`fake_lima_transport`・`vm_overhead_segment_recording`・`real_runtime_archive_offline_read`・`b2_p1c_synthetic_tests`・`task_b_design_alignment`・`task_b_traceability`・`kiro_development_evidence`。
- 禁止のまま: limactl / Lima / VZの実行（`lima_invocation`・`real_lima_transport_execution`・`vm_lifecycle_execution`）、network・download、child process、Node.jsの実行、製品のprivate data directoryへの書き込み（`production_private_ledger_write`）、Runner Agent、実target、Measured Verification、実測Evidenceの生成・変更、P2以降（`b2_product_implementation_beyond_p1c`）。
- 実装: `src/controller.ts`（製品の入口: 承認済みのpinに固定、private ledgerだけ）、`src/controller-core.ts`（核。package entryから出さない）、`src/testing/`（試験専用: 合成pinの入口、memory / 一時directoryのstore）、`src/private-ledger-store.ts`、`src/lima-command.ts`・`src/lima-host-checks.ts`・`src/lima-backend.ts`。

| ID | 受入 | 結果（合成・オフライン） | 試験 |
|---|---|---|---|
| B2P-ACC-70 | Runtime Pin: 承認済みのpin以外で発行された `VERIFIED_OFFLINE`（`UNTRUSTED_PIN`）は製品のgateを通らない。製品の入口にpinの差し替え口が無い。試験専用の入口・合成pinのgateはpackage entryから到達できない | PASS | `runtime-trust.test.ts`・`boundary.test.ts` |
| B2P-ACC-71 | 製品のledger: repository外の専用directory、owner-only、symlink / path traversalの拒否、書き手の排他（lock）、容量の事前・事後の検査、新しいdirectory entryのfsync、P1cでは本番directoryを開かない | PASS | `private-ledger-store.test.ts` |
| B2P-ACC-72 | 製品のledgerでのcrash・lockの残存・運用者のtokenによる解除・回収、途中で切れた最後の行・破損したchain、未回収のrunがあれば次のrunを拒否 | PASS | `private-ledger-store.test.ts` |
| B2P-ACC-73 | Lima: FRESH_VM_PER_TRIAL、VMの再利用・並列の禁止、ledgerのintentの前の作成の禁止（backendが独立に検査）、未削除のVMがあれば次の試行を拒否 | PASS | `lima-backend.test.ts` |
| B2P-ACC-74 | Lima: 削除の偽陽性の拒否（exit 0でも一覧にある、exit 非0、一覧の失敗・不正、LIMA_HOMEの欠落）、作成済みVMは `delete` の成功＋不在の確認が必須（B1の規則） | PASS | `lima-backend.test.ts` |
| B2P-ACC-75 | Lima: crashの後の再起動したbackendでの回収（RUNのpreflightは残ったVMで止まり、RECOVERYでledgerのVMだけを削除） | PASS | `lima-backend.test.ts` |
| B2P-ACC-76 | Lima: Run Deadline・取消（起動の後・targetの実行中）、`TIMEOUT` と `CANCELLED` の区別 | PASS | `lima-backend.test.ts` |
| B2P-ACC-77 | Lima: command injection（VM名は資源IDのhashから導出、argvは閉じた操作だけ、pathの文字種・`..`・先頭 `-` の拒否、socket pathの長さ）、環境変数は最初から組み立て（LIMA_HOME・HOME・固定のPATH・LANGだけ） | PASS | `lima-command.test.ts`・`lima-backend.test.ts` |
| B2P-ACC-78 | Host filesystem / network: 構成はB1のtemplateと同じ（mountなし・port forwardなし・network追加なし・agent / X11転送なし・proxy envなし）、起動後の12項目の検査（B1と同じ集合）＋network / diskの追加なし。outer host loopback blockは主張しない（Lima 2.2.1の制約） | PASS | `lima-command.test.ts`・`lima-backend.test.ts` |
| B2P-ACC-79 | 異常なbackend結果のfail-closed（timeout、起動の失敗、不正な結果、例外、未知の値）と、実transportの拒否（`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED = false`） | PASS | `lima-backend.test.ts`・`lima-command.test.ts`・`boundary.test.ts` |
| B2P-ACC-80 | 読み取りだけのhost check（limactlの所有・権限、LIMA_HOME・config dirのowner-onlyとrepository外、imageのsymlink） | PASS | `lima-host-checks.test.ts` |
| B2P-ACC-05（U） | VM overheadの区間の記録（backendが単調時計で6区間を記録、`TRIAL` を含めない、削除の未確認はVERIFY_ERROR） | PASS（R = NOT_RUN） | `lima-backend.test.ts` |

- P1cの実機の受入: `NOT_RUN`（実transportなし）。実archiveのオフライン照合: `VERIFIED_OFFLINE`・`APPROVED_PIN`（読み取りだけ、2026-11-05）。guest内の実行による確認: `NOT_RUN`。PGP署名: `NOT_PERFORMED`。

## 10. B2 Real Execution Readiness（Authorization `TASK_B_B2_REAL_READINESS_CODE_ONLY`、codeと偽のprocess adapterの試験だけ）
- 許可: `b2_p1abcd_code_reuse_and_fixes`・`real_lima_transport_code`・`fake_process_adapter_tests`・`private_ledger_controller_integration`・`human_gated_execution_entry_code`・`one_vm_smoke_plan`・`test_tempdir_ledger_io`・`real_runtime_archive_offline_read`・`b2_real_readiness_synthetic_tests`・`task_b_design_alignment`・`task_b_traceability`・`kiro_development_evidence`。
- 禁止のまま: 子processの起動（`child_process_spawn`）、limactl / VM / Smoke / Fullの実行、実行のGateの有効化（`real_execution_gate_enablement`）、guest内の実行、network、製品のledgerへの書き込み、Node.jsの実行、P2以降、Measured Verification。
- 実装: `src/process-transport.ts`（実transportの論理、閉じた理由の分類、停止の契約の検査）、`src/real-transport-entry.ts`、`src/transport-authority.ts`（自己申告の `kind` を信用しない登録簿。package entryから出さない）、`src/execution-gate.ts`、`src/run-session.ts`、`src/smoke-one-vm.ts`、`src/testing/{transports-for-tests,session-for-tests}.ts`。修正: `lima-backend.ts` の「作成済み」の判定を、`create` の成功を見たときだけ立つ `created` に分けた（`UNCONFIRMED` を作成の成功と誤認しない）。

| ID | 受入 | 結果（合成・オフライン） | 試験 |
|---|---|---|---|
| B2P-ACC-81 | 実transport: argvだけ・shellなし・stdinなし・固定の環境変数・停止の上限をadapterへ渡す | PASS | `process-transport.test.ts` |
| B2P-ACC-82 | 不正なcommand / env / timeout（`buildLimaCommand` が作らないもの）はadapterに届かない（`COMMAND_REJECTED`） | PASS | `process-transport.test.ts` |
| B2P-ACC-83 | 終了・signal・timeout（TERM / KILL）・停止の上限の超過・回収の未確認・出力の上限・起動の失敗の閉じた分類、矛盾した事実は契約違反（fail-closed） | PASS | `process-transport.test.ts` |
| B2P-ACC-84 | 実行の認可が無ければ完全に停止: gated transportは作れない、偽のdecisionは無効、未登録のadapter / 自己申告の `kind: 'fake'` は拒否 | PASS | `process-transport.test.ts`・`boundary.test.ts` |
| B2P-ACC-85 | Human-gatedの入口: 全ての検査が個別に効き、この範囲では常にREFUSED。実行の後のbinding（HEAD・ledgerのdigest・最終状態） | PASS | `execution-gate.test.ts` |
| B2P-ACC-86 | private ledger session: 開始・終了・crash（lockを残す）・stale lockの自動解除の禁止・運用者による解除の後の回収・未回収のrunがあれば次のrunを拒否・本番のdirectoryを開かない | PASS | `run-session.test.ts` |
| B2P-ACC-87 | `UNCONFIRMED` を作成の成功と誤認しない・crashの前後の作成と削除の区別・誤った `DELETE_VERIFIED` を作らない | PASS | `lima-backend.test.ts`・`run-session.test.ts` |
| B2P-ACC-88 | 1-VM Smokeの合成E2E（実transportの論理＋偽のadapter＋Lima backend＋1台の上限＋Guest Agentなし）: SMOKE-01〜08 = PASS（synthetic）、SMOKE-09 = NOT_RUN。失敗はFAILになる | PASS | `smoke-one-vm.test.ts` |
- 実機の受入: 全て `NOT_RUN`（`b2-real-smoke-1vm-plan.md`）。

## 11. B2 Pre-Smoke Hardening（Authorization `TASK_B_B2_PRE_SMOKE_HARDENING_CODE_ONLY`、codeと合成の試験だけ）
- Human Decision: `B2_PRE_SMOKE_HARDENING_CODE_ONLY_AUTHORIZED`（Real Readinessの監査 91/100 `ACCEPTED_WITH_CONDITIONS` の条件への対応）。basis `3d4ba3d`、移行のcommit `79b6b5e`。
- 許可: `prep-policy.json` の `implementationAllowed` のとおり（`human_authorization_verification_code`・`trusted_execution_context_design`・`head_integrity_verification_code`・`private_run_registry_implementation`・`ledger_recovery_hardening`・`human_gate_integration_code`・`one_vm_execution_orchestration_code`・`real_process_adapter_source_only_preparation`・`fake_process_adapter_tests`・`evidence_provenance_hardening`・`test_tempdir_ledger_io`・`b2_pre_smoke_synthetic_tests` ほか）。
- 禁止のまま: `child_process_spawn`・`lima_invocation`・`real_lima_transport_execution`・`vm_lifecycle_execution`・`network_access`・`guest_execution`・`production_private_ledger_write`・`real_execution_gate_enablement`・`one_vm_smoke_execution`・`measured_*`・`git_push` ほか。
- 実装: `src/human-authorization.ts`、`src/code-integrity.ts`、`src/run-registry.ts`、`src/execution-orchestrator.ts`、`src/process-supervisor.ts`、`src/testing/orchestrator-for-tests.ts`。変更: `src/execution-gate.ts`（検証済みの認可・文脈のsnapshot・Run Registryを入力にした。旧い入力 `headShaBefore`・`store`・`priorLedgers` と旧いruleは廃止）、`src/smoke-one-vm.ts`（観測の発行とclassの導出、`NOT_VERIFIED`）、`src/private-ledger-store.ts`（試験用のregistryの `runs/<runId>` を受け付ける）、`src/lima-backend.ts`（`lastPreflight` の読み取り）。

| WP | 受入 | 結果（合成） | 試験 |
|---|---|---|---|
| WP2 | Ed25519の署名・信頼の起点・鍵の有効期間・失効・信頼できる時計・有効期間・replay・scope / operation / commit / code digest / pin / VM 1台 / private data rootへの結び付けを、それぞれ期待したruleで拒否。製品の検証は常に `trust_anchor_absent`＋`trusted_clock_absent` | PASS | `human-authorization.test.ts` |
| WP2 | HEAD（loose ref・detached・packed-refs、曖昧 / 不正 / symlink / worktreeの拒否）、code digest（全fileとpackage.json、linkの拒否）、snapshotの比較 | PASS | `code-integrity.test.ts` |
| WP3 | Run Registry: 登録 → directory、閉じるときのdigest、孤立 / 欠けたdirectory、stale lock（自動で外さない）、crashの後の未close、`recovery_required`、digestの不一致、run IDとnonceの再利用、同時のsession、壊れたregistry、途中で切れた最後の行の修復の記録、本番のrootの拒否 | PASS | `run-registry.test.ts` |
| WP4 | Orchestrator: 製品は認可の段階でREFUSED（registryに触れない、process 0回）。偽造の認可・Gate REFUSED・回収が要る・Admissionの拒否・Runtime Pinの不一致 → process 0回。HEADの変更 → `CONTEXT_CHANGED`。codeの変更 → 作成の前に止まり `NOT_BOUND`。2台目のVMは作らない。削除の未確認 → 次のrunを拒否。正常系 → ledgerとregistryが一致 | PASS | `execution-orchestrator.test.ts`・`execution-gate.test.ts` |
| WP5 | 監視の論理: 正常・TERM・KILL・回収されない・起動の失敗・出力の上限・signalの失敗・資源の解放（例外の後も1回）・primitiveの例外はtransportで `ADAPTER_THREW` | PASS | `process-supervisor.test.ts` |
| WP6 | Evidenceのclassは導出（宣言しない）。発行していない / 写した / 変えた観測は `NOT_VERIFIED`。合成のE2EはSMOKE-01〜08 = PASS（synthetic）、SMOKE-09と実機のSmokeは `NOT_RUN` | PASS | `smoke-one-vm.test.ts`・`execution-orchestrator.test.ts` |
| WP7 | 敵対的: 作成の後のcrash、registryのlockの奪取、削除の偽の成功、二重の削除がない、synthetic → measuredの偽造、replay | PASS | 上の各試験 |

- 静的な境界の変更（報告）: `boundary.test.ts` の「`src/testing/` の外に `implements ProcessAdapter` が無い」を、「`src/process-supervisor.ts` の `SupervisedProcessAdapter` だけ（`process-transport.ts` をtypeだけimport）。どのsrcも `ProcessPrimitive` を実装しない。子processのmoduleはimportしない」に変えた。I/Oの許可に `code-integrity.ts`（fs・path、書き込みなし）と `run-registry.ts`（fs・os・path）を加えた。書き込む試験は、自分で `mkdtempSync(path.join(os.tmpdir(), …))` を呼ぶか、`test/support/hardening-fixtures.ts` の一時directoryだけを使う。
- 変異の試験: srcの40か所の規則を一時的に壊し、39件を試験が検出した。残る1件は `code-integrity.ts` のsymlinkの明示の拒否で、通常のfileとdirectory以外を全て拒否する分岐が同じ入力を拒否するので検出されない（重複した防御）。最初の実行で残ったSMOKE-08のledger digestの比較は試験の不足で、試験を加えて検出した。
- 実機の受入: 全て `NOT_RUN`（`b2-real-smoke-1vm-plan.md`）。

## 12. B2 Async Execution Boundary & Trusted Adapter Hardening（Authorization `TASK_B_B2_ASYNC_BOUNDARY_HARDENING_CODE_ONLY`、codeと合成の試験だけ）
- Human Decision: `B2_ASYNC_TRUSTED_BOUNDARY_CODE_ONLY_AUTHORIZED`（Pre-Smoke Hardeningの監査 91/100 `B2_PRE_SMOKE_HARDENING_ACCEPTED_WITH_CONDITIONS` の条件への対応）。basis `09f8655`、移行のcommit `285cd98`。
- 許可: `prep-policy.json` の `implementationAllowed` のとおり（`async_controller_implementation`・`async_transport_backend_implementation`・`async_process_supervisor`・`process_primitive_interface_and_fakes`・`trusted_adapter_hardening`・`production_execution_path_restriction`・`code_integrity_scope_expansion`・`evidence_provenance_hardening`・`registry_correctness_fixes`・`b2_async_synthetic_tests` ほか）。
- 禁止のまま: Pre-Smoke Hardeningのdeniedの全て、加えて `os_process_binding_implementation`・`trust_anchor_or_signing_key_generation`。
- 実装: `src/async-process-supervisor.ts`・`src/async-process-transport.ts`・`src/async-execution-orchestrator.ts`・`src/trusted-capabilities.ts`・`src/measured-evidence.ts`・`src/testing/{async-transports-for-tests,async-orchestrator-for-tests}.ts`。変更: `controller-core.ts`（generator＋2つのdriver）、`lima-backend.ts`（`LimaBackendLogic`＋`LimaBackend` / `AsyncLimaBackend`、回収できない子があれば削除を確認しない）、`code-integrity.ts`（Manifest v2、snapshotはv2だけ）、`human-authorization.ts`・`execution-gate.ts`（v2のdigestだけ）、`run-registry.ts`（欠落の検出）、`process-transport.ts`・`execution-orchestrator.ts`（同期の製品の経路の退役）、`smoke-one-vm.ts`（`AsyncOneVmCap`、measuredの条件）、`lima-command.ts`（`CANCELLED` の結果）、`controller.ts`（`startRunAsync`・`recoverRunAsync`）。

| WP | 受入 | 結果 | 試験 |
|---|---|---|---|
| WP2 | 同期／非同期の一致（12の場面、全ての呼び出しでのcrashと回収、Lima backendの6の場面と処理の段の故障） | SYNTHETICALLY_VERIFIED | `async-equivalence.test.ts` |
| WP3 | 非同期の監視: 正常・非0・signal・TERM・KILL・回収できない・SIGKILLの失敗・escalation中の終了・起動の失敗・specの拒否・出力の上限・primitiveの例外・開始前 / 起動中 / 実行中 / 複数回 / 後始末中のcancellation・解放は1回 | SYNTHETICALLY_VERIFIED | `async-process-supervisor.test.ts` |
| WP4 | 信頼の境界: 製品は認可の段階でREFUSED（rootに触れない、起動0回）、注入した実装は無視、発行されていない / 起源の違うcapabilityの拒否、製品のcapabilityは作れない、`REAL_GATED` 風の試験のtransportの拒否 | SYNTHETICALLY_VERIFIED | `async-orchestrator.test.ts`・`boundary.test.ts` |
| WP5 | Manifest v2: 両packageのsrc・lockfile・pin・policy・依存・linkの変更、欠落、予期しないfile、link、drift、v1 / 未知の形式の拒否、前後の一致 | SYNTHETICALLY_VERIFIED（実repositoryは `VERIFIED_OFFLINE`） | `execution-integrity.test.ts` |
| WP6 | Measured: REAL_GATED風のadapter・偽造したprocessの結果・写した / 変えた観測・欠けたledger・違うcode digest・違う認可・違う後始末・synthetic → measuredの昇格は全てmeasuredにならない | SYNTHETICALLY_VERIFIED | `measured-evidence.test.ts` |
| WP7 | Registry: 空のledgerの有無・欠落・読めない・壊れた・切れた・`NO_LEDGER_RECORDS` / cleaned / recovery_requiredの区別 | SYNTHETICALLY_VERIFIED | `run-registry.test.ts`・`async-orchestrator.test.ts` |
| WP8 | 非同期の合成E2E: 正常・認可の拒否・Runtimeの不一致・codeの変化・Admissionの拒否・timeout・cancellation・cancellation＋後始末の失敗・crash・回収の失敗・VMの作成 / 削除の失敗・stale lock・Registryの不一致・Evidenceの改ざん・1台の上限 | SYNTHETICALLY_VERIFIED | `async-orchestrator.test.ts` |
| — | 実機の1-VM Smoke | NOT_RUN | — |

- 試験の変更（報告）: (1) 同期の製品の入口の試験は「AUTHORIZATIONでREFUSED」から「`SYNC_PATH_RETIRED` で何も読まずにREFUSED」へ（より厳しい）。(2) 認可・gateの試験のcode digestをv2の形式に変え、v1の拒否の試験を加えた。(3) `boundary.test.ts`: `recordTransportAuthority` と `withTestAdapter` を `async-process-transport.ts` に許し、`bindPostRunCore` を `async-execution-orchestrator.ts` に許した。smokeの静的な規則は「REAL_GATEDはELIGIBLEの評価があるときだけmeasured」に強めた。非同期の境界の静的な検査を3件加えた。(4) fake repositoryをManifest v2の配置にした。
- 変異の試験: srcの42か所を一時的に壊し、最初の実行で37件を検出。残った5件のうち4件は試験の不足で、試験を加えて検出した（transportの開始前のcancellationの検査、要求に紛れ込ませたlive policy、Lima backendの独立したwrite-aheadの検査、非同期の報告の形の検査）。残る1件（`beginRun` が空のledger fileを作る処理）は、`PrivateLedgerStore.open` も空のfileを作るので検出されない（重複した防御）。最終 41/42。prep checkerの変異3件も全て検出した。

## 13. B2 OS Binding & Execution Safety Closure（Authorization `TASK_B_B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY`、codeと合成の試験だけ）
- Human Decision: `B2_OS_BINDING_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED`（Async Boundary Hardeningの監査 88/100 `ACCEPTED_WITH_CONDITIONS` の条件への対応）。basis `f4a1ecf`、移行のcommit `717a8f1`。
- 許可: `execution_boundary_hardening`・`async_supervisor_hardening`・`os_process_binding_source_implementation`・`isolated_child_process_source_import`・`timer_monotonic_clock_source_implementation`・`config_writer_source_implementation`・`trusted_capability_factory_design`・`fake_os_primitive_tests`・`b2_os_binding_synthetic_tests` ほか。
- 禁止のまま / 追加: `child_process_spawn`・`os_process_binding_execution`・`actual_process_signal_delivery`・`actual_os_process_lifecycle_testing`・`approved_os_adapter_registration`・`production_capability_enablement` と、以前のdeniedの全て。
- 実装: `src/run-permit.ts`・`src/os-process-binding.ts`・`src/os-clock-timer.ts`・`src/vm-config-writer.ts`。変更: `async-process-supervisor.ts`（Start Ticket・期限・取消・group・timer）、`async-process-transport.ts`（新しい報告の形と理由、`PROCESS_OWNERSHIP_UNCONFIRMED_REASONS`）、`controller.ts`（permit、同期の退役）、`run-session.ts`（回収の拒否の伝達、`recoverSessionCore`）、`async-execution-orchestrator.ts`（permitの発行、所有権が未確認ならrunを閉じない）、`lima-backend.ts`、`measured-evidence.ts`、`process-transport.ts`（理由の追加）、`src/testing/session-for-tests.ts`。

| WP | 受入 | 結果 | 試験 |
|---|---|---|---|
| WP1 | Authorizationの移行・凍結・復活 / 合成 / 拡大 / 実行の有効化の拒否 | PASS | `tools/prep/check.test.mjs` |
| WP2 | 直接の `startRun()` / `startRunAsync()` / 回収の拒否、backend・clockの注入、偽のpermit、偽のadapterの昇格、退役した同期の入口、試験の経路の維持 | SYNTHETICALLY_VERIFIED | `public-api-closure.test.ts`・`boundary.test.ts` |
| WP3 | 起動の期限、起動中の取消、遅れた起動、起動の結果の区別（子なし / 不明 / 例外）、groupの残存 | SYNTHETICALLY_VERIFIED | `async-process-supervisor.test.ts` |
| WP4 | 期限・取消・TERM・grace・KILL・回収の期限・不明な子・資源の解放、timerの漏れなし、二重のsignal / releaseなし、未処理のrejectなし、出力 / releaseの失敗 | SYNTHETICALLY_VERIFIED | `async-process-supervisor.test.ts`・`async-orchestrator.test.ts` |
| WP5 | OS Bindingの契約（argv・shellなし・stdin閉・環境変数の写し・新しいgroup・exitとcloseの区別・負のpgid・signal 0・出力の上限・release） | SYNTHETICALLY_VERIFIED（偽のOS操作）。実OSは NOT_RUN | `os-process-binding.test.ts`・`boundary.test.ts` |
| WP6 | 単調時計（減らない・FAULT・overflow）、timer（期限・dispose・drift・段）、Config Writer（原子的・上書きなし・symlink・traversal・検証・所有の片付け） | SYNTHETICALLY_VERIFIED | `os-clock-timer.test.ts`・`vm-config-writer.test.ts` |
| WP7 | 不明な子 / 未回収 / groupの残存 / releaseの失敗 / 起動の例外 / 後始末中のcrash → `recovery_required`、runを閉じない | SYNTHETICALLY_VERIFIED | `async-orchestrator.test.ts` |
| WP8 | `process_ownership_confirmed` の追加、`ADAPTER_THREW` / `REAP_UNCONFIRMED` からmeasuredにならない | SYNTHETICALLY_VERIFIED | `measured-evidence.test.ts`・`async-orchestrator.test.ts` |
| — | 実機1-VM Smoke | NOT_RUN（BLOCKED） | — |

- 既存の試験の変更（報告、全て厳しくする方向）: (1) 直接の `startRun()` は `sync_execution_path_retired`、`recoverRun()` は `recovery_permit_required` を期待する（以前は `ledger_store_not_private`）。(2) 製品のsessionの試験は「RUNTIME_NOT_VERIFIEDで終わる」から「実行しない（sync退役）・backend 0回・ledgerは空」へ。(3) 回収の流れの試験は試験用の入口（`recoverRunForTests`・`recoverSessionForTests`）へ移し、製品の入口が拒否することを加えた。(4) 監視の試験は新しい状態の語彙へ書き換え、故障の注入を増やした。(5) Measuredの条件の数を11から12へ。(6) `boundary.test.ts`: `node:child_process` と時計 / timerの例外を1つずつの隔離moduleに限り、使い方を行ごとに固定し、製品から到達できないことを検査する規則を加えた（既存の規則は削っていない）。
- 変異の試験: srcの40か所を壊し、最初の実行で37件を検出。残りの3件のうち2件（permitの1回だけの使用、製品のorchestratorのpermitの発行）は、この範囲ではpermitを発行できず実行で到達できないので、静的な検査を加えて検出した（実行での検証は NOT_RUN）。残る1件（signalの二重送信の防止）は、呼び出し側が同じsignalを2回呼ばないので検出されない（重複した防御）。最終 39/40。prep checkerの変異3件も検出。

## 14. B2 Process Ownership & Recovery Safety Closure（Authorization `TASK_B_B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY`、codeと合成の試験だけ）
- Human Decision: `B2_PROCESS_OWNERSHIP_CLOSURE_CODE_ONLY_AUTHORIZED`（OS Binding Safety Closureの監査 88/100 `ACCEPTED_WITH_CONDITIONS` の条件への対応）。basis `c192b5a`、移行のcommit `da85888`。
- 許可: `process_ownership_state_machine`・`process_group_signal_safety`・`late_start_ownership_hardening`・`handle_lifecycle_hardening`・`config_writer_crash_consistency`・`orphan_detection_reconciliation_design`・`recovery_invariant_hardening`・`fake_os_primitive_tests`・`test_tempdir_ledger_io`・`b2_process_ownership_synthetic_tests` ほか。
- 禁止のまま / 追加: `production_vm_config_write`・`trusted_wall_clock_enablement` を追加。`child_process_spawn`・`os_process_binding_execution`・`actual_process_signal_delivery`・`actual_os_process_lifecycle_testing`・`approved_os_adapter_registration`・`production_capability_enablement` と以前のdeniedの全て（43件）。
- 変更: `async-process-supervisor.ts`（`SignalResult`・`GroupProbe`・`ReleaseResult`・`HandleState`・`OWNERSHIP_STATES`・`ProcessOwnershipRegistry`、回収の後はsignalを送らない）、`os-process-binding.ts`（signalの権限、最初に付けるlistener、観測者の保持、`lifecycle`・`groupStates`）、`async-process-transport.ts`（`handleState`、`unresolvedOwnerships`）、`async-execution-orchestrator.ts`（未解決の所有と構成のfileでrunを閉じない）、`lima-backend.ts`（`ConfigWriter.recoveryRequired?()`）、`measured-evidence.ts`、`vm-config-writer.ts`（intent・所有の記録・reconcile・故障の注入）、`index.ts`。

| WP | 受入 | 結果 | 試験 |
|---|---|---|---|
| WP0 | 前提の確認（HEAD・basis・未追跡のB1 Evidence・flags） | PASS | — |
| WP1 | Authorizationの移行・凍結 | PASS | `tools/prep/check.test.mjs`（80件） |
| WP1 | PGID再利用・signalの前の子の終了・確認とsignalの間のgroupの消滅・groupの同一性の不明・子の後に残るgroup・二重のsignal・誤ったtoken・権限を失った後の片付け | SYNTHETICALLY_VERIFIED。実OSは NOT_RUN、§18の論証は NOT_PROVEN | `os-process-binding.test.ts`・`async-process-supervisor.test.ts`・`boundary.test.ts` |
| WP2 | 起動が解決しない・期限の後の起動・取消の後の起動・SIGKILLの拒否・回収されない・回収の遅れ・groupの残存・Controllerのcrash・遅れた起動の重複した通知 | SYNTHETICALLY_VERIFIED | `async-process-supervisor.test.ts`・`async-orchestrator.test.ts` |
| WP3 | 起動後のerror・release要求の後のerror・exitの後のclose・closeの後のexit・重複したerror / exit・子が不明なままのrelease・pipeの失敗・回収の遅れ・回収の確認の欠如 | SYNTHETICALLY_VERIFIED | `os-process-binding.test.ts` |
| WP4 | 各段の失敗（write・fsync・link・tmpのunlink・directoryのfsync）・公開の直後のcrash・directoryの置き換え・同じ内容の置き換え・再起動の後の孤児・片付けの失敗・一時fileの差し替え | SYNTHETICALLY_VERIFIED（OSの一時directoryだけ） | `vm-config-writer.test.ts` |
| WP5 | 所有の不明・groupの不明・回収の未確認・権限の喪失・遅れた起動の未解決・handleの未確認・構成の孤児・VMの削除の未確認のどれかでcleanedにしない、製品はREFUSED、合成はmeasuredにならない | SYNTHETICALLY_VERIFIED | `async-orchestrator.test.ts`・`measured-evidence.test.ts` |
| — | 実OSの受入（`b2-async-execution-boundary.md` §22 ROS-01〜14） | NOT_RUN / NOT_PROVEN | — |
| — | 実機1-VM Smoke | NOT_RUN（BLOCKED） | — |

- 既存の試験の変更（報告、全て厳しくする方向）: (1) 監視の試験とbindingの試験は新しいAPI（`signalGroup(sig, token)`・`probeGroup()`・`release()` の結果・`handleState`）へ書き換えた。以前の「子の終了の後に残るgroupをkillして消す」期待は、「signalを送らず `recovery_required`」へ変えた。(2) 遅れた起動のorchestratorの試験: 「SIGKILLを送ってreleaseした」から「回収・groupの消滅・releaseが確認されるまで未解決、回収されなければ観測者を残す」へ。(3) Config Writerの試験: 公開の後のdirectoryに所有の記録 `.<name>.owned` が残ることを期待する（以前は公開したfileだけ）。(4) `boundary.test.ts`: bindingのsignalの権限の検査の順序と、公開の後の失敗でfileを消さないことの静的な検査を加えた（既存の規則は削っていない）。
- 変異の試験: srcの23か所（PGID再利用・遅れた起動の回収・観測者の保持・構成の孤児・片付けの同一性・Recoveryの強制・製品から到達できないこと）を壊し、最初の実行で21件を検出。残りの2件（公開した名前と一時fileのinodeの照合、Measured Evidenceの未解決の所有の条件）に試験を加え、再実行で検出（最終 23/23）。

## 15. B2 Durable Ownership & Final Safety Closure（Authorization `TASK_B_B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY`、codeと合成の試験だけ）
- Human Decision: `B2_DURABLE_OWNERSHIP_FINAL_SAFETY_CODE_ONLY_AUTHORIZED`（Process Ownership Closure＋CI監査の修正 `55ed4e8` の `ACCEPTED_WITH_CONDITIONS` の条件への対応）。basis `55ed4e8`、移行のcommit `9144caf`。
- 許可: `async_ownership_watcher_fix`・`durable_ownership_journal`・`private_registry_recovery_audit_integration`・`crash_consistency_design`・`file_identity_fail_closed`・`concurrent_ownership_reservation`・`synthetic_fault_injection`・`fake_os_primitive_tests`・`test_tempdir_ledger_io`・`b2_durable_ownership_synthetic_tests` ほか。
- 禁止のまま / 追加: `production_ownership_journal_write` を追加（44件）。子processの起動・signalの配送・実OSのlifecycleの試験・limactl・VM・network・guest・本番のledger / config・実行の有効化・製品のcapability・adapterの登録・Trusted Wall Clock・鍵の生成・Measured・Smoke・AWS・push・merge。
- 新規: `src/ownership-journal.ts`（`DurableOwnershipJournal`・`replayOwnershipJournal`）、`test/durable-ownership.test.ts`。変更: `async-process-supervisor.ts`（予約・journal・監視の catch）、`run-registry.ts`（journal の作成・close / 回収 / 監査の検査・`unresolvedOwnership`）、`async-process-transport.ts`（`attachOwnershipJournal`・`ownershipJournalDurable`）、`async-execution-orchestrator.ts`（journal の接続）、`measured-evidence.ts`（`durable_ownership_journal`）、`vm-config-writer.ts`（birth time の状態・保持した fd・identity の状態）、`index.ts`。

| WP | 受入 | 結果 | 試験 |
|---|---|---|---|
| WP0 | 前提の確認・Authorizationの移行・凍結・復活 / 合成 / 拡大の拒否 | PASS | `tools/prep/check.test.mjs`（83件）、checkerの変異 3/3 |
| WP1 | timer / probe / release の例外、reject する exit、遅れた exit、異常な handle、supervisor が返った後の watcher の失敗で unhandled rejection 0件 | SYNTHETICALLY_VERIFIED | `durable-ownership.test.ts`・`async-process-supervisor.test.ts`・`boundary.test.ts` |
| WP2 | 起動の前の intent、intent の失敗で起動しない、crash の各点の再構成、torn / 改ざん / 別 run / 自己申告の解決 / 欠損 / 安全でない file、registry との不一致、回収 API の拒否 | SYNTHETICALLY_VERIFIED（OS の一時 directory） | `durable-ownership.test.ts`・`async-orchestrator.test.ts` |
| WP3 | live fd、記録の同一性、birth time の欠如 / 不安定、不一致、確かめられない状態で消さない | SYNTHETICALLY_VERIFIED（macOS で STABLE を観測、他は seam） | `vm-config-writer.test.ts` |
| WP4 | 同時の起動でも上限を守る、不明な slot を開放しない | SYNTHETICALLY_VERIFIED | `durable-ownership.test.ts` |
| WP5 | Watch Failed・状態不明・journal の不完全 / 破損・予約の未解決・group 不明・回収の未確認・config の同一性不明 / 孤児で cleaned にしない、Measured は NOT_VERIFIED、製品は REFUSED | SYNTHETICALLY_VERIFIED | `async-orchestrator.test.ts`・`measured-evidence.test.ts`・`run-registry.test.ts` |
| — | 実OSの受入 ROS-01〜19 | NOT_RUN / NOT_PROVEN | — |

- 既存の試験の変更（報告）: (1) `measured-evidence.test.ts` の条件の数を12から13へ（追加の条件、厳しくする方向）。(2) 同じ試験の「先に未解決の record がある registry」の作り方を、削除した `open()` から `reserve()`＋`unconfirmed()` へ（同じ場面）。(3) `vm-config-writer.test.ts` の再起動の後の採用を期待する3件は、安定した birth time を返さない file system では SKIP（その環境の fail-closed は新しい seam の試験が確かめる。macOS では SKIP なし）。(4) `boundary.test.ts`: journal module の I/O の許可、書き込む試験の一覧への追加、予約 → intent → 起動の順序と catch の静的な検査を追加（既存の規則は削っていない）。
- 変異の試験: src の18か所（未捕捉の rejection・intent の省略・journal の破損の受け入れ・crash の後の所有の消失・不明な所有の開放と自己申告の解決・birth time 不明での所有・同時の上限の超過・Measured の昇格）を壊し、18件全てを検出（D01・D02 は静的な検査を除いても挙動の試験で検出）。

## 16. B2 Limited OS Process Lifecycle Harness Preparation（Authorization `TASK_B_B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY`、codeと合成の試験だけ）
- Human Decision: `B2_LIMITED_OS_HARNESS_PREPARATION_CODE_ONLY_AUTHORIZED`（Durable Ownership `a9a6f17` の `B2_DURABLE_OWNERSHIP_CODE_ONLY_ACCEPTED_WITH_CONDITIONS` の後）。basis `a9a6f17`、移行のcommit `1736229`。
- 許可: `isolated_os_lifecycle_test_harness`・`harness_safety_gate_and_allowlist`・`durable_ownership_journal_test_integration`・`harness_evidence_schema`・`synthetic_process_lifecycle_tests`・`synthetic_fault_injection`・`fake_os_primitive_tests`・`test_tempdir_ledger_io`・`next_human_gate_proposal_documentation` ほか。
- 禁止のまま / 追加: `os_lifecycle_harness_execution_enablement`・`real_os_verified_evidence_generation` を追加（46件、既存の順序のまま）。子processの起動・signalの配送・実OSのlifecycleの試験・limactl・VM・network・guest・本番のledger / journal / config・製品のcapability・鍵の生成・Measured・AWS・push・merge。
- 新規: `test/os-lifecycle-harness/`（gate・allowlist・isolation・scenarios・observer・emergency-stop・evidence・harness）、`test/os-lifecycle-harness.test.ts`。変更: `test/boundary.test.ts`（末尾にHarnessの静的検査を3件追加。既存の規則は変えていない）。`src/` の変更なし。
- 設計: `b2-limited-os-harness.md`。次のHuman Gateの提案: `b2-limited-os-authorization-proposal.md`（提案だけでは何も許可しない）。

| WP | 受入 | 結果 | 試験 |
|---|---|---|---|
| WP0 | 前提の確認・Authorizationの移行・凍結・復活 / 合成 / 拡大の拒否 | PASS | `tools/prep/check.test.mjs`（86件） |
| WP1 | Test専用、製品から到達しない、実行用Entryは常にREFUSED、npm / CIで暗黙に実行しない | SYNTHETICALLY_VERIFIED・静的検査 | `boundary.test.ts`・`os-lifecycle-harness.test.ts` |
| WP2 | 固定のcommandだけ、任意の実行物 / 引数 / shell / traversal / 相対path / cwd / 環境変数 / network / limactl / AWS / git / scriptを拒否、実行物の同一性 | SYNTHETICALLY_VERIFIED | `os-lifecycle-harness.test.ts` |
| WP3 | root・書き込み先・durableなjournal・起動の前のintent・同時数・上限 | SYNTHETICALLY_VERIFIED（OSの一時dir） | 同上 |
| WP4 | signalの不変条件1〜7、Emergency Stop、Controller Crashの後の評価（自動のkillなし） | SYNTHETICALLY_VERIFIED | 同上 |
| WP5 | ROS-01〜19の整理、HS-01〜08の全てが合成でSYNTHETICALLY_VERIFIED | SYNTHETICALLY_VERIFIED | 同上 |
| WP6 | Evidence Schema、発行・偽造の拒否、REAL_OS_VERIFIEDを生成しない | SYNTHETICALLY_VERIFIED | 同上 |
| WP7 | 17の否定の試験 | SYNTHETICALLY_VERIFIED | 同上 |
| — | 実OSの受入 ROS-01〜19 | NOT_RUN / NOT_PROVEN | — |

- 既存の試験の変更（報告）: `tools/prep/check.test.mjs`・`tools/b2-entry/test/authorization-migration.test.mjs` の現在のscopeの更新（前回と同じ形）。`boundary.test.ts` は追加だけ。製品の試験694件はそのまま。
- 変異の試験: Harnessの38か所を壊し、最初の実行で34件を検出。3件は試験を追加して検出。1件（`GROUP_REMAINS_ALIVE` の冗長な2経路の片方）は観測上同値で、両方の除去は検出。

## 17. B2 Limited OS Execution Preparation（Authorization `TASK_B_B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY`、codeと合成の試験だけ）
- Human Decision: `B2_LIMITED_OS_EXECUTION_PREPARATION_CODE_ONLY_AUTHORIZED`（`5e89b5c` の `ACCEPTED_WITH_CONDITIONS` の後）。basis `5e89b5c`、移行のcommit `aa7d182`。
- 許可: `harness_entry_interface_preparation`・`execution_precondition_design`・`dedicated_inert_ci_workflow`・`evidence_eligibility_rules`・`fake_os_primitive_tests`・`synthetic_fault_injection`・`test_tempdir_ledger_io`・`next_human_gate_proposal_documentation` ほか。
- 禁止のまま / 追加: `real_os_binding_wiring`・`real_os_verified_evidence_issuance`・`ci_real_os_job_execution`・`trusted_human_key_enablement` を追加（50件、既存の順序のまま）。
- 新規: `test/os-lifecycle-harness/{real-entry.ts,real-os-evidence.ts}`、`.github/workflows/os-lifecycle-harness.yml`（inert）、`b2-limited-os-hs01-execution-proposal.md`。変更: `harness.ts`（Rejection Monitor）、`os-lifecycle-harness.test.ts`、`boundary.test.ts`。`src/`・`verify.yml`・`package.json` の変更なし。

| WP | 受入 | 結果 |
|---|---|---|
| WP0 | 移行・凍結・復活 / 合成 / denied の削除 / execution scope の注入 / Real Entry・CI の実行の有効化の拒否 | PASS（prep 89件） |
| WP1 | 解除関数を返さない / throw する / 不正な monitor は REFUSED、起動0件、unhandled 0 | SYNTHETICALLY_VERIFIED |
| WP2 | HS-01 の Entry は常に REFUSED（偽の policy・環境変数・argv・primitive の注入・monitor の欠如でも）、条件のデータ検査 | SYNTHETICALLY_VERIFIED・静的検査 |
| WP3 | workflow は手動だけ・job は静的に無効・権限 / secrets / cache / checkout なし・拒否の step だけ、`verify.yml` 不変 | 静的検査（Environment の保護は NOT_PROVEN） |
| WP4 | 13の条件、合成の昇格の拒否、CI の SUCCESS だけでは不合格、発行は常に REFUSED | SYNTHETICALLY_VERIFIED |
| WP5 | HS-01 の受入 A01〜A11、制約、失敗の扱い、Blocker | データと試験 |
| — | 実OSの HS-01 | NOT_RUN |

- 既存の試験の変更（報告）: `boundary.test.ts` の「workflow は `verify.yml` だけ」を「`os-lifecycle-harness.yml` と `verify.yml`」に変えた（緩める変更。新しい file は追加の試験で内容を固定し、`verify.yml` は SHA-256 で固定）。Harness の file 一覧に2件を追加。他は追加だけ。
- 変異の試験: 32件（monitor の欠如・解除関数の不正・Real Entry の許可・CI の自動 trigger・job の有効化・権限・secrets・合成の昇格・replay なしの journal・回収 / GONE / release の欠如・commit の不一致・偽の authorization・Production Flag・REAL_OS_VERIFIED の発行・完全性・CI の SUCCESS）を入れ、全て検出。

## 18. B2 HS-01 Real OS Safety Closure（Authorization `TASK_B_B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY`、codeと合成の試験だけ）
- Human Decision: `B2_HS01_REAL_OS_SAFETY_CLOSURE_CODE_ONLY_AUTHORIZED`（`4bea0f4` の `ACCEPTED_WITH_CONDITIONS` の後）。basis `4bea0f4`、移行のcommit `7c73c41`、実装のcommit `f6af7e7`。
- 許可: `narrow_os_binding_source_change`・`child_working_directory_contract`・`binding_provenance_design`・`observation_event_trace`・`real_os_evidence_eligibility_hardening`・`fake_os_primitive_tests`・`synthetic_fault_injection`・`test_tempdir_ledger_io` ほか。
- 禁止のまま / 追加: `actual_signal_zero_probe`・`real_os_binding_execution_enablement` を追加（52件、既存の順序のまま）。
- 変異: 29件（cwdの欠如 / 誤り、偽のprovenance、fakeのREAL扱い、event順序、close / reap / GONE の欠如、signal 0 の権限の迂回、SIGTERM / SIGKILL、journal との不一致、自己申告の昇格、実行gateの迂回、CIのjobの有効化）中28件を検出、1件は同値。
- 実OSの HS-01: NOT_RUN。
