# PHANTOM REPRO Core: end-to-end構成と信頼境界（WP0、PROPOSED）

状態: PROPOSED（Human未review）。作成: 2026-11-08、起点 HEAD `9cb9a77`（branch `feat/task-b-b2-entry-closure`）。
この文書は設計提案であり、実装・実行の承認ではない。承認は `prep-policy.json` だけが決める
（現在の phase `phantom-studio-client-ui-code-only`、scope `PHANTOM_STUDIO_CLIENT_UI_CODE_ONLY`）。

出典: baseline v1.0 §4〜§9・§11・§16、handoff v1.1 ADR-01〜06・§3・§4・§6、
`.kiro/specs/02-isolated-runner-evidence/design.md`、`docs/evidence/b1/README.md`、
`packages/verifier-core/src/index.ts`、`packages/runner-controller/README.md`、`apps/studio/src/main/capabilities.ts`。

## 1. 流れ

```
Target Definition (Studio draft / ProjectRequest)
  → ReproContract（生成前に人間が承認。Task A validateReproContract）
  → Candidate Generator（未実装・policyで禁止: candidate_generator）
  → Candidate Admission / Isolation Gate（Task B admission.ts・execution-gate.ts。製品は常にREFUSED）
  → Independent Runner（Task B controller・Lima backend。実transportは未登録、実行は禁止）
  → RunRecords（Task A validateRunRecord。実取得は禁止: runrecord_full_acquisition）
  → Measured Evidence（runner-controller measured-evidence.ts。Measured Verification = DISABLED）
  → Verifier（Task A generateVerificationReport。唯一の判定器）
  → Share Review（Task A validateShareManifest / validateApprovalRecord はschemaのみ。作成は禁止: sharing）
  → Receive（未実装）
  → Re-run（未実装。Runnerの承認が前提）
```

判定器は Task A Verifier だけとする。Generator・Runner・Studio・Share は verdict を作らない（handoff ADR-06、
`renderer_verdict_generation` denied）。LLM判定で置き換えない（baseline §5.4）。

## 2. 信頼境界

| 区域 | 信頼 | 入るもの | 出るもの | 境界の規則 |
|---|---|---|---|---|
| T0 原環境（original target） | 保護対象 | — | 人間が明示承認した範囲の読み取りだけ | 書き込みなし（S-01）。Phantomの依存にしない（§3） |
| T1 Candidate generation | 半信頼（生成器のcodeは信頼、入力・model出力は未信頼） | 承認済みReproContract、許可範囲のsource snapshot | Candidate、生成来歴、artifact manifest | 判定code・期待値を変えられない（R-08）。実行権を持たない |
| T2 Generated candidate | 未信頼 | — | — | Runnerの中でだけ実行。host・原環境・他sessionに到達しない（S-04） |
| T3 Host filesystem | 保護対象 | — | — | Runnerは使い捨てVMへ固定treeを渡すだけ。mountなし（B1 TB-ACC-32） |
| T4 Runner environment | 隔離（Lima vz、FRESH_VM_PER_TRIAL、APPROVED_WITH_LIMITATIONS） | 固定のartifact tree、許可済みenv | 観測の生記録 | network default deny、認証情報なし、資源上限（2.3a未決） |
| T5 Observations | 半信頼（Runner Controllerが取得し、guestの自己申告は信用しない） | guest出力 | RunRecord | 自己申告の `kind` を信じない（transport-authority）。digestで結び付け |
| T6 Verifier | 信頼（決定的・純粋関数） | ReproContract、Candidate、RunRecords | VerificationReport | 入力の欠落はPASSにしない（E-01） |
| T7 Shareable artifacts | 人間の承認が必要 | Verifier出力、sanitized candidate | ShareManifest、ApprovalRecord | 承認は内容digest・契約・検査版に結び付け（P-04） |
| T8 Remote recipient | 未信頼（受け取る側から見て送り手も未信頼） | 共有package | 再実行結果 | 受信は未信頼入力。自動実行しない |

## 3. 原物を未申告の依存にしない

- Candidate の artifact manifest は、Runnerへ渡す全fileを列挙し、各fileのSHA-256・mode・出典
  （`generated` / `public_dependency` / `contract_fixture`）を持つ。原環境のpathを持つentryは admission で拒否する。
- Runnerは manifest に無いfileをVMへ渡さない。VMはhostをmountしない（B1 TB-ACC-32で実VM確認済み）。
- 依存は `DependencyPin`（Task A）で固定し、外部取得は Runner の外の別承認（`dependency_materialization_pipeline`）。
- Generator 来歴は「原物のどのsource範囲を読み、何を生成したか」を記録する。原物fileを複製してPhantomと称すことは
  materialization の検査で拒否する（同一digestのfileが原物snapshotと Candidate の双方にある場合は
  `non_independent_candidate` とし、公開依存として宣言されたものだけ除外）。

## 4. 既存実装の再利用

| 必要な部品 | 既存 | 状態 |
|---|---|---|
| ReproContract・Candidate・RunRecord・ShareManifest・ApprovalRecordのschema | `verifier-core` validation | 実装済み（Task A 0.5.0） |
| 決定的Verifier（S1〜S7 gate、A1〜A4軸、finalize、report） | `verifier-core` | 実装済み。合成fixtureで試験 |
| Runner Policy・Admission・Deadline・state machine・ledger・recover | `runner-controller` | 実装済み（偽backend・偽時計・一時dir） |
| Lima argv・host check・backend | `runner-controller` lima-* | 実装済み（偽transportだけ。実transportは拒否） |
| Human Authorization・Execution Gate・Run Registry | `runner-controller` | 実装済み。製品は常にREFUSED |
| Measured Evidence | `runner-controller/measured-evidence.ts` | 形はあるが生成は禁止（Measured Verification DISABLED） |
| 合成Bundleの組立・CLI検証 | `synthetic-cli`（candy-counter fixture） | 実装済み |
| Studio（Reader・表示・draft） | `apps/studio` | 実装済み。GUI E2E 24/24（人間実行、`9cb9a77`以前） |
| Candidate Generator | なし | 未実装・denied |
| Share export / Receive / Re-run | なし | 未実装・denied |

新しい判定器・別のverdict語彙は作らない。Studioは `NOT_INTEGRATED` / `NOT_AUTHORIZED` / `DISABLED` の能力表示を維持する。

## 5. Candidate Generator（WP1）の分割案

1. Input / spec preparation: 承認済みReproContract・ProjectRequestのTask A検証、sensitive path除外
   （`.env*`・`.ssh`・`.aws`・`.git`・`*.pem`・`*.key`、Studio draftと同じ規則）。
2. Materialization: 生成した source tree を一時領域へ書く。実行しない。
3. Validation: Task A `validateCandidate`、manifestとtreeの一致、symlink・絶対path・`..` の拒否、原物fileとの同一性検査。
4. Artifact integrity: canonical manifest の SHA-256（Task A `computeArtifactDigest` を使う）。
5. Admission: Runner の admission へ渡す前の閉じた判定（`ADMITTED` / `REJECTED(reason)`）。admission は実行の許可ではない。

失敗状態（案）: `input_invalid`、`contract_not_approved`、`sensitive_path_in_input`、`materialization_failed`、
`manifest_mismatch`、`non_independent_candidate`、`undeclared_dependency`、`digest_mismatch`。
生成器は実行結果を作らない。生成成功は「対応確認」でも「共有可」でもない（30-halloween-ui、baseline §8）。

## 6. Independent Runner（WP2）のbackend判断

- B1 Final Human Gate: Lima v2.2.1 vz、Ubuntu 26.04 arm64、FRESH_VM_PER_TRIAL、`APPROVED_WITH_LIMITATIONS`。
  実VMで network default deny・認証情報canary・mountなし・namespace・permission正規化をprobeで確認済み（`docs/evidence/b1/`）。
- B1は「隔離backendの能力」を固定fixtureで確かめたもので、生成candidateの実行や製品Runnerの検証ではない。
- 未決: 資源上限の既定値（tasks 2.3a）、engagement tracing方式（2.6）、Node.js runtime の guest 内確認（2.1b、offline照合のみ済み）。
- macOS上の安全な実装の見込み: 構成上は可能（hostはlimactlのargvだけ、shellなし、固定env、専用LIMA_HOME）。
  ただしhost側のprocess起動（`child_process_spawn`・`lima_invocation`）と実行gateの有効化が全て denied のため、
  この batch で実行経路を作ることも試すこともできない。containerやhost subprocess単独の隔離は採用しない
  （design.md §2の比較で非推奨）。

要求された型と既存の対応: RunnerRequest → `startRun` の入力、RunnerPolicy → `policy.ts`（runner-policy/v1）、
CandidateArtifact → TargetArtifactManifest（design.md）、ExecutionEnvironment → RuntimeProfile＋runtime pin、
RunRecord → Task A RunRecord、RunnerFailure → `reasons.ts` の私的語彙、CleanupResult → ledger の回収判定
（`cleaned` / `recovery_required`）。新しい型を重ねて作らない。

## 7. Measured Evidence（WP3）

Evidence に必要な項目（candidate・reference・環境・entrypoint の identity、exit、stdout/stderr digest、時間、資源、
scenario/trial id、入出力digest、来歴、失敗、完全性）は Task A RunRecord と Task B design.md §8 の RunRecord 項目で
既に定義されている。planned / recorded / executed の区別は Studio 表示と Verifier S6 で実装済み。
合成fixtureは executed 数を増やさない（Studio は executed 0 を表示）。

変更が必要な場合は Task A 契約変更（`task_a_verifier_or_contract_change` denied）であり、別reviewが必要。
この batch では契約を変えない。

## 8. Share / Receive / Re-run（WP4）

baseline §7.2〜§7.4・§9 に従う。要点:
- 作業directoryのzip化ではなく、許可リストから新しく組み立てる。
- Share Review は file inventory、秘密文字列検査、sensitive path、size 上限、symlink 禁止、digest、来歴、
  人間承認（内容digest・契約・検査版に結び付け、内容変更で失効）。
- Receive は schema・manifest・hash・path traversal・展開上限・symlink・未知形式を検査し、未信頼入力として扱う。
- Re-run は受信検証・admission・人間の実行承認の後だけ。表示は original / imported / locally re-executed を分ける。
- 自動upload・GitHub投稿はしない（baseline §7.3）。

全て `sharing` denied のため未実装。

## 9. 本batchとpolicyの不一致

依頼（WP1〜WP5の実装）と active policy は次の点で一致しない。policyを優先し、実装しなかった。

| 依頼 | policy の denied 項目 |
|---|---|
| Candidate Generator 実装 | `candidate_generator`、`automatic_phantom_generation` |
| Runner 実行経路 | `full_runner_execution_engine`、`runner_agent`、`child_process_spawn`、`lima_invocation`、`runner_controller_integration`、`runner_adapter_execution` |
| Measured Evidence 接続 | `measured_evidence_generation_or_change`、`measured_verification_enablement`、`runrecord_full_acquisition` |
| Verifier 契約の拡張 | `task_a_verifier_or_contract_change` |
| Share / Receive / Re-run | `sharing`、`public_verification_summary_generation` |
| 統合 e2e | `runner_controller_integration`、`real_world_bug_e2e` |

Human Decision `CORE_DEVELOPMENT_DIRECTION_APPROVED` は依頼文に「既存Policyの範囲内」と明記されており、
policy の拡張ではない（00-product: 承認は `prep-policy.json` だけで決まる）。
