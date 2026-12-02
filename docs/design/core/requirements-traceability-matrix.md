# 受入試験33件の追跡表（product level、2026-11-08、HEAD `9cb9a77`）

対象: baseline v1.0 §11 の33件（意味を変えない）。Studio側の詳細は `apps/studio/docs/requirements-traceability.md`。
WP番号は本batchの依頼のWP（WP1 Generator、WP2 Runner、WP3 Measured Evidence、WP4 Share、WP5 統合、WP6 文書）。

状態の意味:
- IMPLEMENTED: product level で合格条件を実測で満たした。**現時点で該当なし。**
- PARTIAL: product の経路の一部が実装・試験済み。残りは「残り」欄。
- BLOCKED_BY_POLICY: 残りの実装が active policy で denied。
- BLOCKED_BY_HUMAN_GATE: code はあるが、実行・有効化に人間のgateが必要。
- NOT_IMPLEMENTED: 部品が無く、policy上の扱いも未定。

試験の種類: [C] 契約・単体、[S] 合成fixture、[B1] B1の実VM probe（隔離backendの能力。candidate実行ではない）、[G] Studio GUI E2E（人間実行）。
REAL_OS で candidate を実行した Evidence は全件で0件。

| ID | 部品 | WP | 試験 | Evidence | 状態 | 残り | 必要な許可 | 次の確認 |
|---|---|---|---|---|---|---|---|---|
| F-01 | Studio draft、Generator | WP1 | [C] studio `draft.test.ts` | draftは公開targetを拒否しない | BLOCKED_BY_POLICY | 公開appを入力にした生成 | `candidate_generator` | 公開fixtureで生成→admission |
| F-02 | Task A 四セル、Runner | WP2/3 | [S] synthetic-cli candy-counter、[C] verifier | bug無しでも契約・比較が成立（合成） | PARTIAL | 実R0/R1/P0/P1実行 | Runner実行gate | 1件の実比較 |
| F-03 | Verifier、Studio Share Review | WP4 | [C] screens.test、[G] G-05 | 共有と検証が分離 | PARTIAL | 実検証run | Runner実行gate | 私的runで完結を確認 |
| F-04 | Verifier S6、Studio Trace | WP3 | [C] verifier gate、[G] G-05 | ログだけでPASSにならない（合成） | PARTIAL | source取得・実観測 | `runrecord_full_acquisition` | 欠落入力のREAL_OS試験 |
| F-05 | Task A `checkRuntimeProfileUsability`、Studio capabilities | WP2 | [C] studio.test、[G] G-04 | 実行前に理由表示 | PARTIAL | 実profileのpreflight | Runner実行gate | 未対応profileでadmission拒否 |
| R-01 | Verifier A1 | WP3 | [S] candy-counter variants | 合成でA1判定 | BLOCKED_BY_HUMAN_GATE | 実測R0/P0 | REAL_OS・Measured | 実行後にverify |
| R-02 | Verifier A2 | WP3 | 同上 | 合成でA2判定 | BLOCKED_BY_HUMAN_GATE | 実測R1/P1 | 同上 | 同上 |
| R-03 | Verifier A3 delta | WP3 | 同上 | 合成でdelta分類 | BLOCKED_BY_HUMAN_GATE | 実測4セル | 同上 | 同上 |
| R-04 | Verifier `target_was_mocked` | WP1/3 | [S]、[C]、[G] G-08 | 合成のmock候補をFAIL | PARTIAL | 実candidateのengagement観測 | Generator＋tracing（tasks 2.6未決） | 実mock候補で棄却 |
| R-05 | Verifier A4 control | WP1/3 | [C] control/a4 | 合成で固定値をFAIL | PARTIAL | 条件変更の実run | Generator＋Runner | 固定値候補を実行して棄却 |
| R-06 | Task A正規化（CORE_1_SUPPORTS_NORMALIZATION） | WP3 | [C] repro-contract | 契約の範囲のみ | PARTIAL | 実データの正規化検証 | Measured | 時刻・IDを含む実観測 |
| R-07 | Verifier S6 `initial_state_not_recreated`、FRESH_VM_PER_TRIAL | WP2/3 | [C] TA-ACC-46、[B1] TB-ACC-03 | 合成で未再作成をUNVERIFIED、B1で試行ごとのVMを決定 | PARTIAL | 製品Runnerでの試行ごとのVM | Runner実行gate | 2試行のcanary |
| R-08 | Verifier S1 protected、Reader | WP1 | [C] s1-protected、[G] G-10 | 改ざんbundleをREJECTED | PARTIAL | Generator側の書き込み隔離 | `candidate_generator` | 生成器が契約を書けないことの試験 |
| R-09 | Verifier S7 establishment、statistics | WP3 | [C] s7、statistics | 合成で不安定参照を不成立 | PARTIAL | 実反復run | REAL_OS・Measured | 反復実行 |
| R-10 | Verifier `change_mismatch` | WP1 | [S] wrong-change-p1 | 合成で不一致 | PARTIAL | 実codeへの変更転記 | `candidate_generator` | 転記不能patchで未対応 |
| S-01 | Runner（mountなし）、Studio書き込み範囲 | WP2 | [B1] TB-ACC-32、[C] boundary.test、[G] G-11 | backendはhostをmountしない | PARTIAL | 製品Runnerでの原環境不変の実測 | Runner実行gate | 実行前後のhash比較 |
| S-02 | Runner network | WP2 | [B1] TB-ACC-04〜07、[G] G-02 | backendで外向き遮断 | PARTIAL | 製品Runnerでの遮断と分類 | Runner実行gate | 禁止通信の実試行 |
| S-03 | Runner 認証情報 | WP2 | [B1] canary、[C] draft.test | backendでcanary不達 | PARTIAL | 製品Runner | 同上 | canary試験 |
| S-04 | FRESH_VM_PER_TRIAL | WP2 | [B1] TB-ACC-03 | backendで分離 | PARTIAL | 製品Runner | 同上 | session間canary |
| S-05 | ledger・recover | WP2 | [B1] TB-ACC-08〜10、[C] controller-core・run-registry | 基礎のcleanupを実VMで確認 | BLOCKED_BY_HUMAN_GATE | 取消・crashの実run | `actual_os_process_lifecycle_testing` 等 | 中断→recover |
| P-01 | Share inspection | WP4 | — | — | BLOCKED_BY_POLICY | 秘密検査の実装 | `sharing` | 植え込み値の拒否 |
| P-02 | Share inspection | WP4 | — | — | BLOCKED_BY_POLICY | 構造検査 | `sharing` | 禁止構造の拒否 |
| P-03 | Share inspection | WP4 | — | — | BLOCKED_BY_POLICY | archive・log検査 | `sharing` | 既知経路の試験 |
| P-04 | Task A `validateApprovalRecord` | WP4 | [C] artifacts validation | schemaのみ | PARTIAL | 承認の作成・失効 | `sharing` | 内容変更後の拒否 |
| P-05 | License review | WP4 | [C] screens.test（「未実施」表示） | — | BLOCKED_BY_POLICY | license検査 | `sharing` | 未確認codeを差し戻し |
| E-01 | Verifier S6、Studio status | WP3 | [C] status.test、s6 | 欠落を成功にしない（合成） | PARTIAL | 実欠落Evidence | Measured | 欠落RunRecordの実試験 |
| E-02 | Reader digest・session id、Run Registry | WP3/5 | [C] bundle-adapter、run-registry | 合成で一つのbundleに結び付け | PARTIAL | 実run IDとの結び付け | `runner_controller_integration` | Runner run IDで表示 |
| E-03 | Verifier `self_run_private`、public-boundary | WP4 | [C] public-boundary、screens.test | 表示・語彙 | PARTIAL | 公開summary経路 | `public_verification_summary_generation` | 公開summaryの文言試験 |
| U-01 | Studio | WP6 | [G] G-03 | 合成の一連操作 | BLOCKED_BY_HUMAN_GATE | 利用者試験・実engine | 人間の利用者試験 | 第三者操作 |
| U-02 | Studio | WP6 | [C] studio.test | 区分表示 | BLOCKED_BY_HUMAN_GATE | 利用者試験 | 同上 | 同上 |
| U-03 | Studio | WP6 | [G] G-07・G-10 | 合成の取消・拒否 | PARTIAL | Runner resume | Runner実行gate | 実中断 |
| U-04 | Studio a11y | WP6 | [C] a11y.test（axe）、[G] G-14 | keyboard・非色表示 | PARTIAL | 実browserの人間review | 人間review | VoiceOver等 |
| D-01 | Share、Receive、Runner | WP4 | — | — | BLOCKED_BY_POLICY | 全部 | `sharing`＋Runner実行gate | 別環境で再実行 |
| UI-F01 | Studio Verifier FAIL artwork（`docs/design/references/VerificationFail.png`） | WP6 | — | — | BLOCKED_BY_POLICY | FAIL verdict のときだけの表示、代替 text、GUI 回帰試験、人間の見た目の受入（`ui-f01-verification-fail-artwork.md`） | `apps_studio_change` | 合成 FAIL bundle で表示、UNVERIFIED・REJECTED・NOT_RUN で非表示 |

集計: IMPLEMENTED 0、PARTIAL 21、BLOCKED_BY_POLICY 7、BLOCKED_BY_HUMAN_GATE 6、NOT_IMPLEMENTED 0（計34。UI-F01 を 2026-11-09 に追加）。
この集計は `apps/studio/docs/requirements-traceability.md`（Client-ready 4 / Partial 13 / Open 16）と視点が違う
（あちらはStudio clientの寄与、こちらはproduct全体の経路）。どちらも product 完成を示さない。

試験区分の実績（本batch時点）:
1. Contract-level PASS: verifier-core・runner-controller・synthetic-cli・studio の node:test / Vitest（数値は worklog）。
2. Integration-level PASS: なし（Runner と Studio / Verifier は未接続）。
3. Synthetic verification PASS: synthetic-cli candy-counter（合成）。
4. REAL_OS execution PASS: candidate 実行は0件。B1 は隔離backendのprobeだけ。
5. End-user workflow PASS: なし（GUI E2E 24/24 は合成bundleの操作試験）。
