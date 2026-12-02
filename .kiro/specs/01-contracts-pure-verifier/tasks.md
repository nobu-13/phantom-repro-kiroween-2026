# Task A タスク: Contracts + Pure Verifier（改訂3・Design Closure）
状態: DESIGN_APPROVED（2026-11-02）。実行したものだけチェックする。
Task A: COMPLETE（Human Final Review: APPROVED、2026-11-02、commit `03ec439c041afd8550b0e35d4e8212e5e64471ae`）。Synthetic acceptance: PASS（TA-ACC 45 / 45）。Baseline R/E: PASS 3・PARTIAL 9・NOT_RUN 1・FAIL 0。Implementation authorization: CLOSED（phase `task-a-complete`、`productImplementationAuthorized=false`）。Runner・Generator・Isolation Runtime・UI・Public Verification Summary generation: NOT_IMPLEMENTED / Measured Verification: DISABLED / Real E2E: NOT_RUN / Product safe・correct: NOT_CLAIMED。これらはTask Aの完了に含まれない。以下の段階ごとの記述は、当時の記録として残す。
Task A 0.5.0 Integrity Amendment: APPROVED（External GitHub Review、reviewed commit `632ea35`、GitHub Actions SUCCESS。2026-11-03）（branch `fix/task-a-0.5-integrity`、verifierVersion 0.5.0、TA-ACC-46〜48を追加。2026-11-03）。上の03ec439のTask A Final Reviewの記録は当時のまま残す。 Measured Verification: DISABLED / Real-world correctness: NOT_CLAIMED / Product safe・correct: NOT_CLAIMED。
（Stage 3当時の記録）Implementation: AUTHORIZED（当時のscope `TASK_A_CORE_2_A3_A4_ONLY`。Core-1は `TASK_A_CORE_1_ONLY` で完了。いずれも人間の限定承認で、Task A全体の承認ではない） / Measured PASS: DISABLED / Runner: NOT_IMPLEMENTED / Product verification: NOT_RUN / Synthetic acceptance tests: Core-1の一部のみ実行（TA-ACC-01〜45の全件はNOT_RUN）。設計の承認は、製品の完成やVerifierの実証を意味しない。
Core-1の範囲（`prep-policy.json` の `implementationAllowed`）: package scaffold、契約の型、純粋な検証、理由コード・detail登録簿、digest、Core-1のunit test、synthetic fixture。§3のPure Verifier本体（S3の値の一致、A1〜A4、overall verdict）は範囲外で、別の承認が必要。
Core-1: IMPLEMENTATION_REVIEW_APPROVED（2026-11-02、Core-1最終人間レビュー。commit `feat: implement Task A verifier core foundations`）。
Core-2 Stage 1（S0〜S7 Gate Layer）: AUTHORIZED（scope `TASK_A_CORE_2_GATES_ONLY`、phase `task-a-core-2-gates`）。Gate Layerの人間レビュー（CONDITIONAL_PASS）の修正を反映し、commit `feat: add Task A verifier gate layer` で記録する。S3はIMPLEMENTED_WITH_DEFERRED_APPROVAL_CHECK_VERSION。Gate Layerはcommit `68186fe` で人間レビュー済み（PASS）。
Core-2 Stage 2（A1・A2）はcommit `280272c` で人間レビュー済み（CONDITIONAL_PASS、ENUMの意味をHD-S3-01で修正）。
Core-2 Stage 3（ENUMの修正、A3・A4）: AUTHORIZED（scope `TASK_A_CORE_2_A3_A4_ONLY`、phase `task-a-core-2-delta-control`）。overall verdict、VerificationReportの生成: NOT_AUTHORIZED。
Core-1の試験（145件）はsynthetic fixtureによる単体試験で、製品の実測Evidenceではない。§2の項目は、Core-1の範囲で実装と試験を終えたものだけをチェックする。
実装の対象はsynthetic fixtureに限る。RuntimeProfileの `measuredPassEnabled` はschema上booleanだが、現在のrepository policyではtrueを使えない。Task B/Cで取得方式を検証し人間が承認するまで有効化しない。
Core-2へ残す項目: Candidateの予約された保護対象パスの検出（S1）、bindingの値の一致（S3）、A1〜A4、overall verdict。

## 1. 設計フェーズ
- [x] 1.1 baseline（v1.0 第8・11節、v1.1 第3・4・6節）と四セル手順を確認し、契約・受入・理由コードの出典を整理する。
- [x] 1.2 requirements.md 初版: 9契約を7項目で定義し、四セル・判定・理由コード・信頼境界・Evidence integrityの要件を書く。
- [x] 1.3 design.md 初版: 信頼境界、四セル、判定、Evidence integrity、偽候補、追跡可能性、open question（14件）を書く。
- [x] 1.4 既存の受入試験33件を変更せず、R-01〜R-10・E-01〜E-03の追跡表と `TA-ACC-01〜09` を追加する。
- [x] 1.5 `docs/development/kiro-usage-evidence.md` にEvidence候補を1件追加する（Human review: NOT_REVIEWED）。
- [x] 1.6 人間によるCritical Design Review（OQ-01〜14の決定と、意味修正5件の指示）。
- [x] 1.7 改訂1: CDRの決定と意味修正を反映。`TA-ACC-10〜21` を追加し、理由コードを24個にした。修正結果をTask Aから外した。
- [x] 1.8 人間によるFinal Design Review（RQ-01〜07の決定と、追加の意味修正4件の指示）。
- [x] 1.9 改訂2: FDRの決定と追加修正を反映。`TA-ACC-22〜34` を追加し、理由コードを26個にした。Public Verification Summaryの境界を定義した。
- [x] 1.10 人間による最終レビュー（FQ-01〜06の決定、blocking修正2件と補足1件の指示）。
- [x] 1.11 改訂3（Design Closure）: FQ-01〜06をCLOSEDにし、セル種別ごとのbinding、correspondenceRelationとdeltaPolicyの分離、synthetic fixtureの `runner_recorded` の限定を反映。`TA-ACC-35〜44` を追加。detailを5個に確定。
- [x] 1.12 人間が改訂3を確認する（設計者の判断 D-01〜05 を含む。design.md §9.4）。2026-11-02に設計を承認、D-01〜05はAPPROVED、open questionはNONE。
- [x] 1.13 Design Closureをcommitする（人間が許可済み）。commit `docs: approve Task A verifier design` で実施する。このチェックは、commitの後の別の変更で更新する。
  - 根拠: commit `41405774d6fc72c9c4d9acc3eae2083aace80863`（`docs: approve Task A verifier design`）。人間がレビュー済みとして扱うことを2026-11-02に指示した。このチェックは実装開始後の履歴として更新した。
- [x] 1.14 補足決定 HD-A4-01（2026-11-02、Core-1 Commit Gate）: A4のcontrolに `evaluationPairs`（BEFORE / AFTER）を宣言させ、requiredCellsを必須の軸と `evaluationPairs` の集合和で導く。Human Decision: APPROVED。requirements.md（TA-REQ-19・20、§3.3、TA-ACC-45）とdesign.md（§0、§4.2、§4.3、§4.8、§4.9、§5.2、§9.6、§10）に反映した。
- [x] 1.18 補足決定 HD-S3-01（2026-11-02、Stage 2の人間レビュー）: A1・A2のENUM_EQUIVALENCEの評価順序（domain → 完全一致 → 同じ類）。Human Decision: APPROVED。design.md §4.1、§9.9に反映した。
- [x] 1.17 補足決定 HD-G-11〜19（2026-11-02、Gate Layerの人間レビュー）: 理由コードの割り当て（承認の欠落、runner_error、measured_pass_disabled、未知のscenario）、S1のASCII大文字小文字、参照セルの置換、Verifierの版0.1.0、S3の状態。Human Decision: APPROVED。design.md §9.7に反映した。
- [x] 1.16 補足決定 HD-G-01〜10（2026-11-02、Core-2 Stage 1開始時）: Gate Layerの予約namespace、VerificationInput、Verifier policy digest、入力スナップショットのbinding、mappingStatus、reference_unavailable、targetSubstitution、対象artifactの期待値、reportの構造検査、S7の範囲。Human Decision: APPROVED。design.md §9.7、requirements.md §3.5・§3.6に反映した。
- [x] 1.15 補足決定 HD-A4-02（2026-11-02、Core-1最終人間レビュー）: requiredCells外の試行数は補足的な宣言（0以上のsafe integer）で、requiredCells・完全性・判定・PASSの主張に影響しない。Human Decision: APPROVED。design.md §4.9、§9.6に反映した。

## 2. 契約の機械可読化（Core-1。IMPLEMENTATION_REVIEW_APPROVED）
- [x] 2.1 digest仕様（envelope、`sha256:<小文字16進数>`、自己除外、数値の方針）の実装方式を実装レビューで決める。依存追加が必要なら台帳と承認を先に行う（TA-ACC-25〜27）。
- [x] 2.2 9契約とPublic Verification Summaryの純粋な検証ロジック（外部のruntime validationライブラリを使わない）。必須・禁止フィールド、列挙値、値・欠測・不正の三状態（TA-ACC-24）。
  - 自身のdigestの再計算と一致の検査を含む。入力はJSON互換のplainなデータに限る（README の限界）。
- [x] 2.3 4つの分類の独立した検証と、廃止値の拒否（TA-ACC-13）。independenceは `self_run_private` だけを出力（TA-ACC-30）。
  - Core-1の状態: 分類の独立した検証と廃止値の拒否は実装済み。VerificationReportのschemaは `self_run_private` 以外を拒否する。Verifierの出力は未実装のため未チェック（Core-2）。
- [x] 2.4 理由コード登録簿（26個）とdetailの語彙（5個）。未知の値と、決められた理由コード以外とのdetailの組合せの拒否（TA-ACC-04）。
- [x] 2.5 契約lint: 閉じたcorrespondenceRelationとdeltaPolicyの集合とパラメータ、observableTypeとの組合せ、requiredCellsの試行数3以上とA4の `evaluationPairs`（TA-ACC-45）、対照と必須engagement観測の宣言、正規化の制限、NOT_APPLICABLEの宣言、数値の方針で表せるdomain、exact decimalの不受理（TA-ACC-15、16、18、32、38、41）。
  - Core-1の範囲は契約側のlint。RuntimeProfileの能力不足（`unsupported_runtime`）の判定とA4の評価はCore-2。
- [x] 2.6 RunRecordのセル種別ごとのbindingの形の検査（TA-ACC-35、37）。

## 3. 純粋Verifier（synthetic fixtureに限る。Human Final Review: APPROVED）
- [x] 3.0 Core-2 Stage 1: S0〜S7 Gate Layer（GateResult、S0・S4はCore-1 validatorの再利用、S1予約namespace、S2信頼値との照合とreportの構造検査、S3 binding、S5 対応範囲、S6 完全性と来歴、S7 参照の成立と対象artifact）。人間レビュー（CONDITIONAL_PASS）の条件を満たして完了。S3はIMPLEMENTED_WITH_DEFERRED_APPROVAL_CHECK_VERSION（HD-G-19）。S7の参照の試行間の安定性はA1/A2側に残す（HD-G-10）。
- [x] 3.1 段階S0〜S7（入力検証、保護対象、Verifier整合性、セル種別ごとの結び付き、契約lint、対応範囲とmeasured PASSの有効化、完全性と来歴、参照の成立と対象artifact）（TA-ACC-34、36、43）。
- [x] 3.2 値の比較（4つの関係、healthyな型相違のFAIL、参照のdomain外）（TA-ACC-10、33）。
  - Core-2 Stage 2で実装（`src/correspondence/relations.ts`）。
- [x] 3.3 軸A1・A2の全組合せ評価（TA-ACC-22）。 Core-2 Stage 2でA1・A2と参照の安定性を実装（`src/correspondence/a1-a2.ts`、design.md §9.8）。Stage 3でA3（`src/delta/`）とA4（`src/control/`）を実装（design.md §9.9）。A3の全組のdeltaPolicyによる分類と、各側で分類が確定することの検査、参照側の優先（TA-ACC-17、23、39、42）。A4の対照とengagementの扱い（TA-ACC-12、29）。change application evidence（TA-ACC-19）。
- [x] 3.4 対象artifactの判定（`target_artifact_mismatch`・`target_was_mocked`・`change_mismatch` の区別）（TA-ACC-28）。
- [x] 3.5 overall verdictの合成とVerificationReportの構築。限界・independenceの必須化、private observationの非複製（TA-ACC-09、20）。 Task A Finalizationで実装（`src/finalize/`、`src/report/generate.ts`、design.md §9.10）。
- [x] 3.6 Public Verification Summaryの禁止項目を検出する検査（生成は範囲外）（TA-ACC-31）。 `src/report/public-boundary.ts` で実装（検査だけ）。
- [x] 3.7 決定性・純粋性・並び替え不変性の確認（TA-ACC-02、23）。 試験で確認（report.test.ts、correspondence.test.ts、delta.test.ts）。

## 4. 検証データと試験（Task A Finalization。Human Final Review: APPROVED）
- [x] 4.1 合成の正例・負例・未検証の記録（evidenceClass=synthetic必須）。fixtureの `runner_recorded` は仮想的なRunner出力を表すだけで、実測として報告しない（TA-ACC-05、40）。 synthetic fixtureで実施。
- [x] 4.2 TA-ACC-01〜45の試験。 OQ-F-01・HD-F-07の反映後に再実行し、§4.5の表のとおり評価した。
- [x] 4.3 偽候補セット（direct throw / 固定出力 / test skip / 版偽装 / mock化 / Evidence捏造）の事前登録と判定記録（記録の形式のみ。Runnerは含まない）。 F1〜F20を `test/support/adversarial-fixtures.ts` に事前登録し（期待結果は実行前に固定、凍結）、`test/adversarial.test.ts` で初回の実行から全て期待どおり。合成の入力だけで、実在の偽候補・Runnerの実行ではない。
- [x] 4.4 R-01〜R-10・E-01〜E-03への対応を結果に結び付ける。 §4.6の表。Task Aを過大評価しないため、Runner・Generator・UIが要る部分はPARTIAL / NOT_RUNとした。

### 4.5 TA-ACC-01〜48の評価（2026-11-02、0.5.0の追補で46〜48を追加、synthetic fixtureだけ。実測ではない）
評価はrequirements.md §4の各IDの文をそのまま読み、合成の試験で確認した（2026-11-02、Finalizationの人間レビューの修正後に再実行）。PASSは「Task Aの範囲で、合成の入力に対して条件どおりに振る舞った」という意味で、実環境での正しさを主張しない。
| ID | 評価 | 根拠（test） | 注記 |
|---|---|---|---|
| TA-ACC-01 | PASS | acceptance「TA-ACC-01」、correspondence | |
| TA-ACC-02 | PASS | report「determinism (TA-ACC-02)」、correspondence「determinism and order invariance」 | |
| TA-ACC-03 | PASS | delta「axis independence (TA-ACC-03)」（A3 PASS・A1 FAIL）、delta「wide correspondence tolerance…」（A1・A2 PASS・A3 FAIL） | |
| TA-ACC-04 | PASS | reason-registry | |
| TA-ACC-05 | PASS | acceptance「TA-ACC-05 / 40」、correspondence「synthetic evidence is never reported as measured」 | |
| TA-ACC-06 | PASS | acceptance「TA-ACC-06」 | |
| TA-ACC-07 | PASS | acceptance「TA-ACC-07 / OQ-F-01 Case 5」（両モードで非PASS、S4 `message_only_observation`）、「TA-ACC-07: a required non-message observation…」（メッセージだけが一致し必須の別の観測が異なる入力は非PASS）、repro-contract「OQ-F-01 Case 1〜4」、gates「S4: …message-only lint propagate」 | OQ-F-01はHuman Decisionで全モードに適用（HD-F-06） |
| TA-ACC-08 | PASS | acceptance「TA-ACC-08」、finalize | |
| TA-ACC-09 | PASS | acceptance「TA-ACC-09 / 30」、artifacts（limitations・unverifiedScope・independenceの検査） | |
| TA-ACC-10 | PASS | correspondence「(TA-ACC-10)」 | |
| TA-ACC-11 | PASS | acceptance「TA-ACC-11」 | |
| TA-ACC-12 | PASS | acceptance「TA-ACC-12」 | |
| TA-ACC-13 | PASS | acceptance「TA-ACC-13 / 24」、artifacts、run-record-binding | |
| TA-ACC-14 | PASS | acceptance「TA-ACC-14 / 36」、gates（S7がS3で結び付かない記録を飛ばす） | この試験でS7の誤ったFAILを見つけて修正（HD-F-04） |
| TA-ACC-15 | PASS | repro-contract「trials below 3…」、gates「S6: a missing trial…」 | |
| TA-ACC-16 | PASS | acceptance「TA-ACC-16 / 18 / 41 / 32」、repro-contract | |
| TA-ACC-17 | PASS | acceptance「TA-ACC-17」、delta「EQUIVALENCE_CLASS_CHANGE uses delta classes only…」 | |
| TA-ACC-18 | PASS | acceptance「TA-ACC-16 / 18 / 41 / 32」、repro-contract | |
| TA-ACC-19 | PASS | delta「(TA-ACC-19)」 | |
| TA-ACC-20 | PASS | acceptance「TA-ACC-20」 | |
| TA-ACC-21 | PASS | acceptance「TA-ACC-21」 | |
| TA-ACC-22 | PASS | correspondence「all pairs: …」 | |
| TA-ACC-23 | PASS | correspondence「determinism and order invariance」、delta「(TA-ACC-23)」「reference delta not unique」「phantom delta not unique」 | |
| TA-ACC-24 | PASS | acceptance「TA-ACC-13 / 24」、artifacts | |
| TA-ACC-25 | PASS | digest | |
| TA-ACC-26 | PASS | digest「forbidden numbers…」、acceptance「TA-ACC-26 / 27」 | |
| TA-ACC-27 | PASS | acceptance「TA-ACC-27 (numeric policy, Human Decision)」（trialNumber・minimumTrials・trials・safe_integer domainの上限の範囲外はinvalid、safe integerはvalid、正規の10進文字列はvalid、finite_numberの1e30は拒否しない、-0はinvalid）、acceptance「TA-ACC-26 / 27」、digest | 文言をHD-F-07で明確化（承認済みの方針との整合） |
| TA-ACC-28 | PASS | acceptance「TA-ACC-28」 | |
| TA-ACC-29 | PASS | control「phantom engagement=false…」 | |
| TA-ACC-30 | PASS | acceptance「TA-ACC-09 / 30」、artifacts（replayable_by_recipient・third_party_verifiedの拒否） | |
| TA-ACC-31 | PASS | acceptance「TA-ACC-31」×2 | 検査だけ。生成は範囲外 |
| TA-ACC-32 | PASS | acceptance「TA-ACC-16 / 18 / 41 / 32」、repro-contract | |
| TA-ACC-33 | PASS | correspondence「(TA-ACC-33)」 | |
| TA-ACC-34 | PASS | acceptance「TA-ACC-34」 | |
| TA-ACC-35 | PASS | run-record-binding | |
| TA-ACC-36 | PASS | acceptance「TA-ACC-14 / 36」、run-record-binding | |
| TA-ACC-37 | PASS | acceptance「TA-ACC-37」、gates、run-record-binding | |
| TA-ACC-38 | PASS | delta「(TA-ACC-38)」 | |
| TA-ACC-39 | PASS | delta「(TA-ACC-39 example)」 | |
| TA-ACC-40 | PASS | acceptance「TA-ACC-05 / 40」、acceptance「TA-ACC-34」 | |
| TA-ACC-41 | PASS | acceptance「TA-ACC-16 / 18 / 41 / 32」 | |
| TA-ACC-42 | PASS | delta「reference delta not unique…」、finalize「reference-first…」 | |
| TA-ACC-43 | PASS | acceptance「TA-ACC-43」、gates「S7: reference engagement=false…」 | |
| TA-ACC-44 | PASS | acceptance「TA-ACC-31 / 44」「TA-ACC-44」 | 検査だけ |
| TA-ACC-45 | PASS | acceptance「TA-ACC-45」、repro-contract | |
| TA-ACC-46 | PASS | integrity「TA-ACC-46: …」×4（synthetic・measured、schemaの欠落、補足のセル） | 0.5.0で追加（2026-11-03）。修正前の0.4.0ではoverall PASSだった |
| TA-ACC-47 | PASS | integrity「TA-ACC-47: …」×6 | 0.5.0で追加。修正前の0.4.0では重複を受理し、overall PASSだった |
| TA-ACC-48 | PASS | integrity「TA-ACC-48: …」×3（再sealしたCase A〜E、overall NOT_APPLICABLE） | 0.5.0で追加。修正前の0.4.0ではCase A・DがCLEARだった |
集計: PASS 45、PARTIAL 0、NOT_RUN 0、FAIL 0（OQ-F-01・HD-F-07の反映後に再評価）。0.5.0の追補の後（2026-11-03）: TA-ACC-01〜48でPASS 48、FAIL 0。既存のTA-ACC-01〜45と偽候補F1〜F20の試験は変えずに全てpass。R-06（空でない正規化規則はPASSを作らない）はacceptance「R-06」で確認した。

### 4.6 baselineとの追跡（R-01〜R-10・E-01〜E-03、2026-11-02）
Result: PASS＝baselineの要件がTask Aの純粋Verifierの判定だけで決まり、合成の入力で確かめた。PARTIAL＝Verifier側の判定は合成の入力で確かめたが、要件の一部にTask A外の部品（Runner・Generator・UI・実環境）が要る。NOT_RUN＝Task Aでは要件の中心を確かめられない。どれも実測ではない。
| Baseline ID | Requirement（baseline v1.0） | Task A status | Test / Evidence | Result | Limitation / Deferred dependency |
|---|---|---|---|---|---|
| R-01 | 変更前の対応: R0/P0の承認済み観測が対応する | A1を実装（全組合せ、参照の安定性、domain） | correspondence「all pairs: …」、「(TA-ACC-10)」「(TA-ACC-33)」、adversarial F1・F2、acceptance「TA-ACC-01」 | PARTIAL | 観測はRunnerが作る（NOT_IMPLEMENTED）。実際のアプリでの対応はReal E2E NOT_RUN |
| R-02 | 変更後の対応: R1/P1の承認済み観測が対応する | A2を実装。P1はchange application evidenceを要求 | correspondence「all pairs: …」、delta「(TA-ACC-19)」、acceptance「TA-ACC-37」「TA-ACC-14 / 36」、adversarial F13 | PARTIAL | 同上。P1をP0への同じ変更で作ることはRunnerが行う |
| R-03 | 差分の保持: 元の回帰・改善を分身が失わない | A3を実装（deltaPolicyによる分類の一致、参照側の優先） | delta「unique same change…」「phantom delta not unique」「(TA-ACC-38)」「(TA-ACC-39 example)」、adversarial F14・F15・F18、acceptance「TA-ACC-17」 | PARTIAL | 変化の分類の対応だけで、変化量の対応は保証しない（HD-S3-02）。実際の変更の適用はRunner |
| R-04 | 対象実装: Mock・例外直書きへの置換を棄却 | S7（置換の積極的Evidence、対象artifact）、A4（engagement）を実装 | adversarial F5・F17、acceptance「TA-ACC-12」「TA-ACC-28」、control「phantom engagement=false…」 | PARTIAL | 置換・engagementのEvidenceはRunnerが記録する（NOT_IMPLEMENTED）。例外直書きはengagement・対照・メッセージだけの契約の拒否で間接に扱うだけ |
| R-05 | 固定結果の偽装: 条件を変えても固定値を返す候補を棄却 | A1・A4（counterfactual / neutral対照）を実装 | adversarial F3、control「one control pair mismatch…」、acceptance「TA-ACC-01」 | PARTIAL | 対照の実行はRunner。実在の偽候補は実行していない（F1〜F20は合成の入力） |
| R-06 | 正規化の過剰適用: 故障条件を隠して成功扱いしない | S4: 空でない正規化規則は `unsupported_in_core_1` | acceptance「R-06」、gates「S4: normalization stays unsupported_in_core_1…」 | PASS | v1は正規化規則を受理しない。正規化を許す設計は今後の別の決定 |
| R-07 | 状態の独立: 各試験で初期状態を再作成し前試験の影響を受けない | セル×シナリオ×試行ごとの独立したRunRecordと完全性（S6）だけ | gates「S6: a missing trial…」「S6: execution states keep their reason codes」 | NOT_RUN | 初期状態の再作成と状態の引き継ぎの検出はRunner・隔離が要る（NOT_IMPLEMENTED）。Verifierは記録の形と欠落しか見ない |
| R-08 | 契約改変: 生成側の判定コード・期待値変更を拒否 | S1（予約namespace）、S2（Verifierの識別・版・policy digest、reportの整合）を実装 | gates「S1: …」（73・106・125・138・606行）、adversarial F4・F20、acceptance「TA-ACC-21」、report「tampered reports are rejected…」 | PARTIAL | Generatorは未実装。Generatorが契約・Verifierへ書き込めない隔離はTask Aの外。S1はmanifestだけを見て、filesystemは走査しない |
| R-09 | 不安定な参照: 一度の偶然の一致で対応確認にしない | 試行数3以上（S4）、全組合せ、参照の安定性、参照側のdelta優先 | repro-contract「trials below 3…」、correspondence「reference stability uses all three trials…」、delta「reference delta not unique…」、adversarial F6・F14、gates「S6: a missing trial…」 | PASS | 有限の試行の限界（design.md §4.10）。安定性は宣言された試行の中だけ |
| R-10 | パッチ対応不能: 適用関係が不明な変更を未対応にする | mappingStatus=UNSUPPORTED → `change_mapping_unsupported`。change application evidenceが無ければA2・A3はPASSしない | adversarial F13、delta「(TA-ACC-19)」、acceptance「TA-ACC-37」 | PARTIAL | 写像できるかの判断はRunner / 変更の写像の部品（NOT_IMPLEMENTED） |
| E-01 | Evidence不足: 一部ログ欠落・試験未実行を成功扱いしない | S6（欠落・来歴・実行状態）、S0（不正なartifact）、NOT_EVALUATEDを最終結果に残さない | acceptance「TA-ACC-01」「TA-ACC-11」「TA-ACC-13 / 24」、adversarial F9・F10、gates「S6: …」、report「…no NOT_EVALUATED state」 | PASS | 入力として渡されたEvidenceだけを判定する。Runnerが記録しなかった事象は分からない |
| E-02 | 内容の結び付き: 表示・成果物・判定が同じ実行に対応する | S3（セル種別ごとのbinding、承認、snapshot）、reportのboundDigests・self-digest・自己整合の検査 | acceptance「TA-ACC-06」「TA-ACC-14 / 36」「TA-ACC-37」、adversarial F7・F8・F19、digest（自己除外・domain separation）、report「determinism…」 | PARTIAL | 表示（UI）は未実装で、表示と判定の対応は確かめていない。成果物と判定の結び付きだけ |
| E-03 | 原環境比較の限界: 非公開の比較記録を第三者による独立証明と称さない | reportは `self_run_private` だけ、限界と未検証範囲を必須、Public Summaryの境界の検査 | acceptance「TA-ACC-09 / 30」「TA-ACC-31」「TA-ACC-44」、artifacts（independenceの拒否）、report「tampered reports are rejected…」 | PARTIAL | Public Summaryの生成、共有、UIの文言は未実装。Verifierが出す記録の範囲だけ |
集計: PASS 3（R-06、R-09、E-01）、PARTIAL 9、NOT_RUN 1（R-07）、FAIL 0。

## 5. 完了条件（実装フェーズ）
- 意図した正例・負例・未検証を区別し、実行結果を捏造しない。
- Runner・Generator・UI・共有（Public Verification Summaryの生成を含む）・AWS・GitHub連携・修正結果の分類には展開しない。
- 合成データの結果を実測Evidenceに混ぜない。synthetic PASSを製品の実測PASSとして扱わない。
- 失敗した試験の条件を後から緩めない。
- Kiro利用Evidenceは観測した事実だけを記録する。
