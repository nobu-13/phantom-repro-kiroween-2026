# MVP WP-M1-L1 実装記録（WP-M1-L1-CODE-ONLY、Local Synthetic Four-Cell Execution、コードのみ）

- 基準：023ef2682e2c239451d1f938230b421cfd1aba74。Decision WP-M1-L1-CODE-ONLY（人間の決定。日付は記録時点の 2026-11-24 を basis に使用）。Execution Permission NOT_GRANTED、Gate3 NO-GO、Production Binding DISABLED。
- 表記：【事実】コード・試験で確認、【設計】今回の判断、NOT_RUN / NOT_PROVEN は実プロセス・実 OS が必要。Kiro の自己点検は独立監査ではない。

## 0. Human Decision の要約（原文ではない）

- L1 方式を採用。対象は Repository 同梱の candy-counter だけ。承認：L1 専用の最小 Policy Migration、限定実行経路のコード実装、Fake Port による試験、Mutation と回帰、ローカル Commit。非承認：実子プロセスの起動、生成コードの実実行、VM / Lima / Guest、実 Filesystem Trial、Network、Production Binding、Push / Merge。
- Verifier（Task A、S6、A4、provenance 判定）は変更禁止。factOrigin local_synthetic_execution、provenanceAssurance claim、engagement absent、Verifier 判定 UNVERIFIED。観測値の比較は別表示（Verifier PASS / FAIL と表示しない、SELF-REPORTED engagement を独立の証拠としない、Measured / Isolated と表示しない）。
- Preflight の実行関連 Denied 7 件と kiro_initiated_execution は付与の対象外。

## 1. Policy Migration

- phase `mvp-local-synthetic-execution-candy-counter-code-only`、scope `MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_CODE_ONLY`、basis 023ef26 / human / 2026-11-24 / WP-M1-L1-CODE-ONLY。
- Denied 148 件は内容・順序とも不変（追加なし）。実行関連の Denied（child_process_spawn、node_runtime_execution、generated_candidate_execution、reference_fixture_execution、real_candidate_execution、os_process_binding_execution、actual_os_process_lifecycle_testing、kiro_initiated_execution ほか）は一つも例外にしていない（check.test で固定）。
- Allowed 8 件：local_synthetic_adapter_code、local_synthetic_run_record_origin_code、local_synthetic_tests、local_synthetic_mutation_tests、local_synthetic_cli_flow_code、local_synthetic_boundary_test_amendment、wp_m1_record、kiro_development_evidence。
- 例外は runner_controller_integration の 1 件、3 パス：`packages/runner-controller/src/local-synthetic-execution.ts`（新規）、`packages/runner-controller/src/candidate-run-record.ts`、`packages/runner-controller/test/wp-m1-local-synthetic-execution.test.ts`（新規）。
- 旧 P3-C1 Policy は `tools/prep/fixtures/wp-d-production-binding-b2-p3c1-code-only-prep-policy.json` にバイト一致で凍結（SHA-256 4f54177fa60d4a1df985650fe759e5693ec1781da9ba778708d96708811d478b、9,343 bytes）し Retired へ。再有効化・名前だけの付け替え・Union は拒否（check.test）。IO Allowance、ISOLATED 規則、Production の Denied は不変。
- コード限定実装に実行 Denied の解除が要らない理由【設計】：アダプタは純粋で、実行は注入された Port に依存し、存在する Port はモジュール内で発行するメモリ上の FAKE だけ（実 Port・Factory・Binding なし、`LOCAL_SYNTHETIC_EXECUTION_PORT_BOUND=false`）。子プロセス・ファイル書き込み・コードの読み込みはどこにもない。

## 2. 変更と再利用

- 新規 `runner-controller/src/local-synthetic-execution.ts`：Allowlist（candy-counter だけ）と固定 digest（case、contract、ChangeSet、runtime profile、reference snapshot、plan、P0 / P1 Candidate、四つの bundle）の照合、四セルの配置（既存 bundle entry と照合済みの bytes）、試行ごとの閉じた要求、Port の閉じた答え、RunRecord への変換、ローカル比較。T1 境界（case-intake / four-cell-plan の importer は固定）のため、両モジュールを import せず、構造の型を持ち、内容は固定 digest で検証する。
- `candidate-run-record.ts`：fact origin `local_synthetic_execution` を追加（producer `synthetic-local-execution` と freshVmConfirmed false が必須、claim・synthetic・engagement absent のまま）。
- synthetic-cli：新規 `src/local-flow.ts`（case flow → アダプタ → Verifier → Bundle）、`case-flow.ts`（runtime profile の読み取り専用 accessor）、`bundle.ts`（origin local_synthetic_execution の manifest、読み込み時に notices・producer・claim・UNVERIFIED を確認）、`labels.ts`（LOCAL の notices）、`test/static-boundary.test.ts`（local-flow.ts だけがアダプタを import、cases.ts の値 import を禁止）。CLI コマンドは追加していない。
- 再利用：case-intake、phantom-engine、four-cell-plan（bindCandidatesToPlan の結果）、candidate-runtime-bundle（buildPhantomBundle、GUEST_APP_ROOT）、candidate-dependency-tree（配置）、candidate-invocation（entry 検査）、candidate-extractors（stdout-json/v1）、candidate-run-record（assembleRunRecord）、verifier-core、Evidence Bundle。os-process-binding の既存 Primitive は将来の実 Port 用で、今回は接続していない。

## 3. 四セルの経路【事実】

- R0 / R1：参照アプリ（app/run-scenario.js ほか 3 ファイル）＋依存 1.0.0 / 1.1.0。P0 / P1：Phantom Engine の分身（app/src/phantom-entry.mjs、package.json）＋依存 1.0.0 / 1.1.0。各試行：argv `[PINNED_NODE_RUNTIME, app/<entry>, in/scenario.json]`、cwd `.`、env `{LANG: C, TZ: UTC}`、shell false、継承なし、isolation NONE_NOT_ISOLATED、network NOT_REQUIRED_NOT_BLOCKED、wall 5,000 ms・grace 1,000 ms・stdout / stderr 各 64 KiB、retry NEVER、writeBackToSource false。24 要求（2 scenario × 4 cell × 3 trial）。
- 答え → executionStatus：配置の読み直し不一致 dependency_materialization_failed、未起動 runner_error、timeout / signal interrupted、終了 completed。無効・欠落の答えは NOT_RUN（RunRecord なし）。truncated の出力は既存 Extractor が解析しない。
- Verifier：ProjectRequest は案件から導出、approval は空（人間が承認した contract がない）、記録は claim。判定 UNVERIFIED（S3 evidence_incomplete、S6 observation_provenance_insufficient が全セル）。UNVERIFIED 以外は local-flow が拒否（fail-closed）。

## 4. 試験・NOT_RUN

- `runner-controller/test/wp-m1-local-synthetic-execution.test.ts`（7 件）、`synthetic-cli/test/local-flow.test.ts`（4 件）。Port の答えはすべて試験データ。実子プロセスの試験はしていない。
- NOT_RUN / NOT_PROVEN：実プロセスでの実行、実際の観測値、配置の読み直し・timeout・出力上限の実 OS での動作、隔離（ローカルの子プロセスは同じユーザー・FS・ネットワーク）、engagement の観測。

---

# WP-M1-L2 Stage 1 実装記録（WP-M1-L2-STAGE1-CODE-ONLY、Local Process Port、コードのみ）

- 基準：105363292c04e0a4656bed3862e2379f37bb61a4（WP-M1-L1）。Decision WP-M1-L2-STAGE1-CODE-ONLY（人間の決定。basis の日付は 2026-11-24 を継続使用）。Execution Permission NOT_GRANTED、Gate3 NO-GO、Production Binding DISABLED、Real Filesystem Trial NOT_RUN。
- LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED=false（変更なし）。実プロセス・実 Filesystem 配置・実 24 trial・CLI 実行は全て拒否。

## 1. Policy Migration【設計】

- 旧 policy を `tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-code-only-prep-policy.json` に byte 一致で凍結（SHA-256 32a6be2a…fb91、9099 bytes）、retired に登録。
- 新 scope MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_REAL_PORT_CODE_ONLY。Denied 148 件は内容・順序とも不変、追加なし。Allowed 9 件。
- 例外 4 件（全て path 固定）：runner_controller_integration（変更した runner-controller 7 ファイル）、os_process_binding_execution（run-root cwd、binding と其の試験）、isolated_module_rule_change（boundary.test.ts）、real_os_primitive_release（local-synthetic-real-port.ts）。後 3 件はコード参照・import・静的契約のみで、実 OS 操作を含まない旨を exceptionScope に明記。
- 維持：child_process_spawn、node_runtime_execution / download、generated_candidate_execution、reference_fixture_execution、kiro_initiated_execution、execution_harness_cli ほか。

## 2. 実装【事実】

- `os-process-binding.ts`：`createRunRootProcessPrimitive(runRoot, tmpdir)`。cwd は `<tmpdir>/phantom-local-synthetic-<英数 6-32>` に固定。spec 自身の cwd、run root 外の引数は拒否。generic / HS-01 primitive は無変更。process.chdir 不使用。
- `local-synthetic-real-port.ts`（新規、どの src からも import されない）：Node v22.18.0 と絶対パス以外を拒否 → mkdtemp（0700 確認）→ 排他作成で配置 → 起動直前の全 tree read-back（余分なファイル・link・mode・SHA-256）→ 既存 supervisor（5 s / grace 1 s / 64 KiB×2、env は LANG / TZ のみ、shell なし）→ run root 削除と結果記録。
- 出力：supervisor は bytes 上限で切った後に UTF-8 文字列を返す。再 encode した text を `UTF8_DECODED_TEXT` と表示し、生 bytes とは表示しない。上限を超えた再 encode 分は切り詰め、truncated とする。
- adapter：非同期 port を 1 trial ずつ await、再試行なし。種別 FAKE / LOCAL_PROCESS_FAKE_DEPS / REAL_LOCAL。非ゼロ終了は OBSERVED にしない。開始不明は START_UNKNOWN、実行扱いにしない。request bytes は非公開に保持し、受け渡し直前に digest を再確認。
- CLI `local-run --case candy-counter --out <dir>`：引数と --out（既存パス・link・親なしを拒否）を検査後、常に REFUSED（exit 3）。何も書かない。Evidence Bundle は FAKE port・NOT_RUN の結果にだけ書く。

## 3. NOT_RUN / NOT_PROVEN

- 実 24 trial、実 Node 22.18.0 での起動、実 FS 配置・削除：NOT_RUN（host は Node v26.8.1。実行時は拒否される見込み）。
- TOCTOU（read-back 後の差し替え）、Network 未遮断、同一ユーザーで非隔離、親 crash 時の子回収：NOT_PROVEN。

---

# WP-M1-L2-A1 修正記録（Execution Boundary & Cleanup Closure、コードのみ）

- 基準：32fe1e680d04243f516a7f9b24e7471b783e63e2。独立監査 79/100 HOLD を受けた Stage 1 のコード限定修正。Policy は変更しない（変更ファイルは全て WP-M1-L2-STAGE1-CODE-ONLY の例外 path 内）。Execution Permission NOT_GRANTED、Gate3 NO-GO、Production Binding DISABLED、Real Filesystem Trial NOT_RUN。

## 1. 実行境界【事実】

| 入口 | 実 OS 操作 | 守るもの |
|---|---|---|
| `issueLocalRealPort` | 実依存（node:fs、OS tmpdir、実 run-root 起動、OS clock） | PRODUCTION 拒否 → `LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED`（false）。`realLocalDeps` は非公開で、この検査の後だけで作る |
| `createRealRunRootProcessPrimitive` | 実プロセス起動（cwd = run root） | binding 自身の `LOCAL_RUN_ROOT_REAL_START_AUTHORIZED`（false）。呼び出し元に関係なく REAL_OPERATIONS より前で拒否 |
| `issueLocalProcessPort('REAL_LOCAL')` | 実行結果を LOCAL_PROCESS と表示 | 許可定数（false） |
| `createRunRootProcessPrimitive(root, tmpdir, ops)` | 呼び出し元の ops のみ。既定値なし、REAL_OPERATIONS に到達しない | 定数では守らない。実起動には呼び出し元自身の process module が必要で、静的に排除（node:child_process は binding だけ） |
| `issueLocalPortOverFakeDeps` / `runLocalTrialOnFakeDeps` | 呼び出し元の依存 | 定数では守らない。実行時に実依存の table と、実 operations を持つ binding の primitive（generic / run root）を拒否。呼び出し元が自作した実 fs table は実行時に判別できず、静的に排除（src は IO allowance、test は boundary.test の書き込み token 検査） |
| `createNodeProcessPrimitive`（既存、無変更） | 実 operations が既定 | 定数では守らない。既存の import 閉包（src から到達不能）のみ |

- REAL_OPERATIONS の参照数は 6 のまま。6 番目は run-root の既定値ではなく、gate 付きの実 run-root factory。
- 型や文字列ラベルは境界にしていない。境界は module 非公開の値（REAL_OPERATIONS、realLocalDeps、WeakMap / WeakSet による出自）と実行時の定数検査。

## 2. Cleanup と残存プロセス【事実】

- 回答に `processResidue`（NONE / UNKNOWN）、`outputOk`、`cleanup`（REMOVED / REMOVE_FAILED / NONE）を追加（閉じた形式）。
- NONE になるのは、子プロセスがない場合か、回収済みで process group が GONE の場合だけ。group の UNKNOWN や残存、開始の不明、supervisor の例外はすべて UNKNOWN。
- Supervisor が例外を投げた場合：started UNKNOWN、residue UNKNOWN。run root の削除は試みる。
- OBSERVED にならないもの：residue UNKNOWN、outputOk=false、cleanup REMOVE_FAILED（reason `process_residue_unknown` / `output_capture_failed` / `run_root_cleanup_failed`）。
- residue UNKNOWN（開始不明、例外を投げた process port、形式外の回答も含む）では run を停止する。残りの trial は NOT_RUN（`run_stopped_after_process_residue_unknown`）で、結果は STOPPED。Verifier へは渡さず、Retry / Recovery もしない。

## 3. EC-ACC-49（b2-entry、全体実行時の 1 件失敗）

- 【事実】失敗は `smoke-root-cause.test.mjs:149` `assert.equal(r.status, 0)` で、actual null。`guestBash` は `spawnSync(..., { timeout: 60000 })` なので、null は 60 s の上限で子プロセスが止められたことを示す。所要 106 s、file 全体 163 s。単独の再実行では 4.9 s で PASS（同じ run の他の watchdog 試験は失敗時・PASS 時とも同程度の時間）。
- 【事実】依存しているもの：実 `bash`、`sleep 0.05` のポーリング、`now_ns` による Node 呼び出し、node --test による file 単位の並列実行（host の並列度 10）。`killed_post_lost` の watcher には safety net がない（`hang` にだけある）。
- 【未検証】仮説：負荷下で watcher が target の pid を読む前に kill を試み、target が残り続けた。または watchdog の時間上限との競合。原因は NOT_PROVEN。試験の Skip や Timeout の延長はしていない。修正には承認範囲外の tools/b2-entry の変更が要る。
- 【未検証】失敗した run で背景の watcher ループが残ったかどうかは確認できていない（sandbox では ps が使えない）。
- 【事実】A1 修正後に同じ条件（regress.sh の全体回帰）で 2 回再実行し、2 回とも PASS（EC-ACC-49 は 6.3 s / 6.4 s、b2-entry 全体は 63 s）。単独 PASS 1 回、全体 PASS 2 回、全体 FAIL 1 回（32fe1e6 の時点）。再現しないため、原因は NOT_PROVEN のまま。

## 4. Stage 2 の最小変更案【設計】（今回は実装しない）

- コード：
  - `local-flow.ts`：`runLocalRealFlow(sources)` で `issueLocalRealPort('LOCAL')` の port を使う。
  - `cli.ts`：`local-run` の許可時の経路を、上の flow と Bundle の書き込みにつなぐ（現在は許可定数が true でも `local_real_port_not_available` で REFUSED）。
  - `bundle.ts` / `labels.ts`：REAL_LOCAL 用の notice、manifest の port / realExecution / outputCapture、reader の検査（Studio の reader エラー説明も合わせる）。現在 `writeLocalSyntheticBundle` は FAKE・NOT_RUN 以外を拒否する。
  - 許可定数 2 つ（adapter と binding）を true にする。
  - Node 22.18.0 で起動すること（`process.execPath` を使うため）。
- Policy：
  - 新しい scope を作り、次の denial に path を固定した例外を付ける：child_process_spawn（binding、real-port）、node_runtime_execution、generated_candidate_execution、reference_fixture_execution、runner_integration_execution_constant_change（2 定数）、execution_harness_cli（local-run）。
  - synthetic-cli の bundle / labels の path を加える。
  - kiro_initiated_execution は維持する（人間が起動する）。
- Evidence ラベル：
  - evidenceClass synthetic、provenanceAssurance claim、engagement absent
  - realExecution は LOCAL_PROCESS_NOT_ISOLATED / PARTIAL_LOCAL_PROCESS / UNKNOWN_PARTIAL、isolation NONE_NOT_ISOLATED、network NOT_REQUIRED_NOT_BLOCKED
  - outputCapture UTF8_DECODED_TEXT、TOCTOU NOT_PROVEN
  - Task A Verifier は無変更で UNVERIFIED

## 5. NOT_RUN / NOT_PROVEN

- 実 24 trial、実 FS、実プロセスの残存と回収、実 group 判定：NOT_RUN。
- 呼び出し元が自作した実 fs table の実行時判別、TOCTOU、Network、非隔離、親プロセス crash 時の回収：NOT_PROVEN。
- EC-ACC-49 の原因：NOT_PROVEN。

---

# WP-M1-L2 Stage 2A 実装記録（STAGE2A_CODE_ONLY_GO、MVP Execution Flow Completion、コードのみ）

- 基準：79570da1872efef7d75e740b5dc93fa0818fb4fe（WP-M1-L2-A1 を受け入れた HEAD）。basis の日付 2026-11-25 は記録時点の日付。
- コード承認のみ。`LOCAL_SYNTHETIC_REAL_EXECUTION_AUTHORIZED=false` と `LOCAL_RUN_ROOT_REAL_START_AUTHORIZED=false` は変更なし。Execution Permission NOT_GRANTED、Gate3 NO-GO、Production Binding DISABLED、Real Filesystem Trial NOT_RUN、実 24 trial NOT_RUN。

## 1. Policy【設計】

- WP-M1-L2 Stage 1 の policy を `tools/prep/fixtures/mvp-local-synthetic-execution-candy-counter-real-port-code-only-prep-policy.json` に byte 一致で凍結（SHA-256 2cb2e0a4…62a9、13296 bytes）し、retired に登録。
- 新 scope は MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2A_CODE_ONLY。Denied 148 件は不変、Allowed 9 件。
- 例外 4 件（すべて path 固定、コードのみ）：
  - runner_controller_integration（runner-controller の 4 path）
  - execution_harness_cli（synthetic-cli の 7 path）
  - real_os_primitive_release（local-flow.ts）
  - isolated_module_rule_change（synthetic-cli の static-boundary.test.ts）
- 旧文言の訂正：REAL_OPERATIONS の 6 番目の参照は、gate 付きの実 run-root factory（`createRealRunRootProcessPrimitive`）である。runner_controller_integration の exceptionScope に記録した。

## 2. 接続した経路【事実】

`cli.ts mainAsync local-run` → 引数と `--out` の検査 → `runLocalRealFlowForBundledCase` → `issueLocalRealPort('LOCAL')`（PRODUCTION を拒否し、2 つの許可定数を検査。どちらかが false なら何も読まず、配置も起動もしない）→ Case Intake → Phantom Engine → Four-Cell Plan → 24 trial → claim-level RunRecords → Verifier（UNVERIFIED）と Local Comparison（verdict ではない）→ `writeLocalSyntheticBundle` → `readBundle` で再検証。

- 同期の `main` は local-run を実行しない（USAGE）。Studio が使う `main` の型は変わらない。
- Bundle を書くのは次の条件をすべて満たす結果だけ：adapter 自身が返した結果（`localResultPortOf`）、COMPLETED、全 trial が port によって開始済み、trial ごとに claim-level record が 1 件。STOPPED、拒否、部分実行の run は表示するだけで、Bundle にしない（exit 3）。
- manifest の `localExecution` は閉じた形式：port、realExecution、isolation NONE_NOT_ISOLATED、network NOT_REQUIRED_NOT_BLOCKED、outputCapture UTF8_DECODED_TEXT、toctou NOT_PROVEN、claim、absent、verifierVerdict UNVERIFIED、localComparisonIsVerdict false、trials、counts、localComparison。
- Reader は trial 表を RunRecords と照合し、比較結果を observations から再計算する。port に属さないラベルや notice も拒否する（既存の `bundle_manifest_labels_invalid` を使うので、Studio の変更は不要）。
- REAL_LOCAL のラベル：`SYNTHETIC | LOCAL_PROCESS_NOT_ISOLATED | NONE_NOT_ISOLATED | NOT_REQUIRED_NOT_BLOCKED | UTF8_DECODED_TEXT | TOCTOU NOT_PROVEN | NOT MEASURED`。
- FAKE_DEPS のラベル：`SYNTHETIC | LOCAL_PROCESS_FAKE_DEPS | NOT RUN | NOT ISOLATED | NOT MEASURED`。

## 3. Stage 2B に必要な人間の操作（Kiro は実行しない）

1. 実行許可：Stage 2B の Human Decision と Policy Migration を行う。必要な例外は次のとおり：
   - child_process_spawn、node_runtime_execution、generated_candidate_execution、reference_fixture_execution（path は binding、real-port、local-flow、cli に固定）
   - runner_integration_execution_constant_change（2 つの定数を true にする）
   - kiro_initiated_execution は維持し、人間が起動する。
2. Node 22.18.0 の確認：`node --version` が `v22.18.0` であることと、`process.execPath` が絶対パスであることを確かめる。Kiro はダウンロードもインストールもしない。他のバージョンでは全 trial が `node_runtime_version_mismatch` で開始されない。
3. 実 24 試行：repo のルートで `node packages/synthetic-cli/src/bin.ts local-run --case candy-counter --out <新しいディレクトリ>` を実行する。`--out` は既存のパスやリンクであってはならない。終了コードは 2（UNVERIFIED）が正常、3 が拒否・STOPPED・部分実行、4 が出力先の拒否。
4. 残存プロセスの確認と回収：実行の前後に `ps -axo pid,pgid,command | grep phantom-local-synthetic` と `ls -d "$TMPDIR"/phantom-local-synthetic-*` を確認する。STOPPED（`process_residue_unknown`）の場合は表示された trial の pgid を人間が確かめ、必要なら手動で終了する。自動回収や Retry はしない。
5. Evidence の保存：`--out` のディレクトリ（manifest.json、verification-input.json、verification-report.json）をそのまま保存し、`node packages/synthetic-cli/src/bin.ts verify --bundle <dir>` で再検証する。あわせて実行コマンド、終了コード、Node のバージョン、日時、host を記録する。公開は別承認（evidence_publication は Denied）。

## 4. NOT_RUN / NOT_PROVEN

- 実 24 試行、実 FS、実プロセス、実 Bundle：NOT_RUN。
- 全ファイルを一貫して書き換えた Bundle（署名なし）の検出、TOCTOU、Network、非隔離、親プロセス crash 時の回収：NOT_PROVEN。

---

# WP-M1-L2 Stage 2A-A1 修正記録（CODE_ONLY_FIX_GO / REAL_EXECUTION_HOLD）

- 基準：efdb8e0164abe8f5920e0a30f2a6b3636fcf35f1。独立監査の 2 点だけを修正した。Policy は変更しない（変更はすべて Stage 2A の例外 path と Allowed 項目の範囲内）。2 つの許可定数は false のまま。

## P1：許可前にソースを読まない【事実】

- `runLocalRealFlow(loadSources)`：最初に `issueLocalRealPort('LOCAL')` を呼ぶ。拒否されたら loader を呼ばないので、Case Package も Generator Sources も読まない。
- `readCaseFlowSources` の呼び出しは loader `loadBundledCase` の中の 1 箇所だけ。`runLocalRealFlowForBundledCase` は loader を渡すだけになった。試験用の `runLocalFlowForBundledCase(port, loadSources)` も同じ loader を使う。
- 修正前は `runLocalRealFlowForBundledCase` が読み込んだ後に許可を確認していた（監査の指摘どおり）。

## P2：非同期 CLI の例外【事実】

- `guardedLocalRun`：既知のエラー（OutputRefused、Bundle、Assembly、Case、Verification、CaseFlowRead）は REJECTED / OUTPUT_REFUSED。それ以外は `INTERNAL_ERROR`（70）で、0 にはならない。診断として、失敗した phase とエラーのクラスと message（1 行、300 文字まで、stack なし）を出す。
- flow の実行を求めた後のエラーでは、real port の場合 `process residue: UNKNOWN` を出し、残存を否定しない。Retry や Recovery はしない。
- `bin.ts`：`mainAsync` の reject を受け取り、INTERNAL_ERROR（70）にする。未処理の Promise reject は残らない。
- 同期の `main` は従来どおり（既知のエラーの集合は変えず、未知のエラーは throw する）。

## 残る NOT_PROVEN

- 実プロセスで、実行開始後に例外が起きた場合の実際の残存状態：NOT_RUN（Stage 2B で人間が確認する）。

---

# WP-M1-L2 Stage 2B prep 記録（WP-M1-L2-STAGE2B-PREP、限定実行の最終準備、コード・Policy・テストのみ）

- 基準：35d6fd340dabecc6083b0bbcddc5e1f8023e31b0。2 つの許可定数は false のまま。実 24 試行、子プロセス、実 FS への配置、Network：NOT_RUN。人間用の入口（local-real-run.ts）も実行していない。
- 適用した scope：MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2B_PREP_CODE_ONLY。Denied 148 件は不変、Allowed 8 件、コードのみの例外が 5 件（runner_controller_integration、os_process_binding_execution、isolated_module_rule_change、execution_harness_cli、real_os_primitive_release）。Stage 2A の policy は凍結した（SHA-256 d6391744…b594）。
- 実行用の scope（child_process_spawn など）は未適用の提案として別ファイルに置く（/private/tmp/wpm1s2b/stage2b-run-authorization.patch）。

## 1. 試験から実 Port に届かない仕組み【事実】

1. `issueLocalRealPort` は、許可定数の値に関係なく試験ランナーの下では拒否する（`test_runner_detected`）。判定に使うのは NODE_TEST_CONTEXT と VITEST の有無だけ。npm test のどの node 試験ファイルも `node --test` の子プロセスとして動き、その環境に NODE_TEST_CONTEXT が入る（実測：child-v8）。
2. REAL_LOCAL の port は `issueLocalProcessPort` からは決して発行されない。発行できるのは、real port が自分の読み込み時に 1 回だけ取得する issuer（`claimRealLocalPortIssuer`）だけで、その issuer も許可定数が false なら拒否する。試験用の runner に REAL_LOCAL ラベルが付くことはない。
3. 一般の CLI（`bin.ts local-run`）は Flow を実行しない（`local_real_entry_required`）。実 Port を求められる入口は `local-real-run.ts` だけで、条件は次の 3 つ：このファイルがプロセスの入口として直接起動されていること、`--confirm LOCAL_PROCESS_NOT_ISOLATED` が付いていること、対象が固定の candy-counter であること。
4. 静的な境界：
   - 実 Port を import するのは `local-real-run.ts` だけ。
   - 試験ファイルが `local-real-run.ts` から import してよいのは純粋関数 `localRealRunEntryRules` だけ。
   - npm script は `local-real-run.ts` を参照しない。
   - package の試験は許可定数の値を固定しない（値の固定は policy の check で行う）。
   - 実 primitive を起動する試験はない。
5. 自動 Retry はない（1 trial につき開始は最大 1 回。STOPPED になったら停止する）。

## 2. 人間が実行する手順（Stage 2B の実行承認の後だけ）

1. 実行用の差分を監査し、適用する。
2. `node --version` が `v22.18.0` であることを確かめる。
3. 前後の確認：
   - `ps -axo pid,pgid,command | grep phantom-local-synthetic`
   - `ls -d "${TMPDIR:-/tmp}"/phantom-local-synthetic-* 2>/dev/null`
4. 実行：`node packages/synthetic-cli/src/local-real-run.ts --case candy-counter --out <repo 外の新しいディレクトリ> --confirm LOCAL_PROCESS_NOT_ISOLATED 2>&1 | tee <log>`。終了コードは `echo ${pipestatus[1]}`（zsh）で確かめる。
5. `node packages/synthetic-cli/src/bin.ts verify --bundle <dir>` で再検証する。Bundle とログを保存する。

## 3. NOT_RUN / NOT_PROVEN

- 実行用の差分を適用したビルドでの全回帰：NOT_RUN（適用は人間の監査と承認の後）。
- 実 24 試行、実 Node 22.18.0、実際の残存プロセス：NOT_RUN。
- NODE_TEST_CONTEXT / VITEST を使わない試験の起動方法（たとえば試験ファイルを node で直接実行する場合）は、試験ランナーの判定では止められない。そのときは入口の判定と許可定数で止まる。

---

# Stage 2B 最終実行前修正（FINAL_CODE_ONLY_FIX_GO / REAL_EXECUTION_HOLD）

- 基準：93c1d561a00a9b64e61d10bb50f3f21b04502514。Policy は変更しない（変更は Stage 2B prep の execution_harness_cli の path と記録だけ）。2 つの許可定数は false のまま。
- 入力の整合性【事実】：`localRunWithIssuer` は、読み込んだ入力（case package、static policy、generator sources）の SHA-256 を、試行の後で Evidence Bundle を書く前に再計算して照合する。
  - 一致しなければ `REJECTED at evidence: inputs_changed_during_run` とし、Bundle を書かない。実行済みの試行は再実行しない。
  - Bundle を書かずに終わった run（STOPPED や部分実行）でも、照合を 1 回行って結果を表示する。
- 実行許可の差分（未適用、repo の外）：`/private/tmp/wpm1s2bf/stage2b-run-authorization.patch`。日付の置換、適用、逆適用、確認の手順は `/private/tmp/wpm1s2bf/STAGE2B-RUN-PROCEDURE.md` に記す。

---

# Stage 2B placement read-back fix（STAGE2B-PLACEMENT-READBACK-FIX、コードのみ）

- 基準：2ca67f43c61cfc26b1333b942ec36f61af89f1ac。2026-11-26 の初回 RUN-ONCE の結果：24 trial すべてが NOT_RUN by=NONE placement_not_verified、Bundle なし。初回の Evidence と history.log は変更しない。
- 原因の仮説（高確度。実際の mode 不一致そのものは記録されていない）：Automation は umask 077 で動いていた（その run の Evidence ファイルは 0600）。そのため `fs.writeFileSync(p, bytes, { flag: 'wx', mode })` で配置した 0o444 のファイルが 0o400 になり、厳密な read-back（mode の照合）が全 trial で不一致になった。
- Fake での再現【事実】：umask を再現した in-memory FS で修正前の table を使うと、umask 077 では 24 件すべてが NOT_RUN（placement_not_verified、notes readback_mismatch）になり、umask 022 では通る。
- 修正【事実】：
  - `writeExclusiveExact`：ファイルを排他的に 0600 で作成し、書き込み、同じ descriptor に `fchmod` で要求どおりの mode を設定し、必ず close する。write、fchmod、close のどれかが失敗すれば placement_failed（NOT_RUN、何も開始しない、run root は削除）。
  - 厳密な read-back、0700 の run root、path の規則は変更しない。
  - CLI の trial 行に port の notes（`notes=…`）を加える。reasons は変更しない。
- Policy：MVP_LOCAL_SYNTHETIC_EXECUTION_CANDY_COUNTER_STAGE2B_PLACEMENT_FIX_CODE_ONLY。Denied 148 件は不変、Allowed 6 件、例外 2 件（コードのみ）。prep の policy は凍結した（SHA-256 04f296ed…80a0）。2 つの許可定数は false のまま。
- 残るリスク：0o277 のように owner の bit を消す umask では、ディレクトリが 0700 にならず read-back で拒否される（安全側で NOT_RUN）。0o555 の配置は単体試験だけで確認した（この case は 0o444 だけを使う）。
