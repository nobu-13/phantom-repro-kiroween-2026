# @phantom-repro/verifier-core（Task A Core-1）
状態: Core-1はIMPLEMENTATION_REVIEW_APPROVED（2026-11-02、scope `TASK_A_CORE_1_ONLY`）。Core-2 Stage 1（S0〜S7 Gate Layer）は人間レビュー済み（commit `68186fe`）。Core-2 Stage 2（A1・A2）はcommit `280272c` で人間レビュー済み。Core-2 Stage 3（ENUMの修正、A3・A4、scope `TASK_A_CORE_2_A3_A4_ONLY`）は実装済み・人間レビュー前。overall verdict・VerificationReportの生成は未承認・未実装。試験はsynthetic fixtureによる単体試験で、製品の実測Evidenceではない。Pure Verifier本体（S3の値の一致、A1〜A4、overall verdict）は含まない。
出典: `.kiro/specs/01-contracts-pure-verifier/`（Design Closure commit `41405774d6fc72c9c4d9acc3eae2083aace80863`）。

## 含むもの
- 10 artifactのTypeScript型と、throwしない純粋なvalidator（`ValidationResult` を返す）。
- 理由コード26個・detail 5個の閉じた登録簿（verdictの情報は持たない）。
- digest: `sha256:` + SHA-256(UTF-8(JCS({artifactType, schemaVersion, payload})))。正規化だけを `canonicalize` 5.1.0に委ね、PHANTOMの数値方針を先に適用する。
- 自身のdigestの再計算と一致の検査（不一致は `self_digest_mismatch`。ReproContractは `observation_contract_missing`、それ以外は `artifact_invalid`。`evidence_binding_mismatch` は使わない）。
- ReproContractのlint（S4のうちRunRecordを使わない部分）とRunRecordのセル種別ごとのbindingの形。

## 実装上の判断（Core-1 Implementation Reviewで確認・指示されたもの）
- 数値: NaN・Infinity・-0は全てのJSON numberで拒否する。`Number.isSafeInteger` は、正確な整数の意味を持つschemaフィールド（試行番号、試行数、`minimumTrials`、`safe_integer` domainの境界）だけに要求する。一般の数値観測は、整数値に見えるという理由だけでは拒否しない。暗黙に丸めない。
- `measuredPassEnabled`: schema上はboolean（true・falseとも構造的に有効）。trueを使えるかは `src/policy/repository-policy.ts` の現在のrepository policyが決め、現在の `TASK_A_CORE_2_GATES_ONLY` ではtrueを使えない（`measured_pass_not_allowed_by_repository_policy`）。Task B/Cで取得方式が検証され人間が承認した後に、policy側で有効化する。
- normalization: Core-1の対応範囲は `normalizationRules = []` だけ。空でない場合は `normalization_unsupported_in_core_1`（category `unsupported_in_core_1`）で、内容が危険だという判定ではない。R-06は実行していない。
- domainの種類（any_json / boolean / string / finite_number / safe_integer / integer_string）はCore-1の内部語彙。将来の型体系として固定しない。observableTypeとの組合せは閉じた表で検査する。
- 識別子・版のラベル: 空でない、整形式、制御文字なし。それ以上の構文（SemVer等）は要求しない。固定が設計で求められる版（runtime、対象依存、ChangeSetの前後）だけ、範囲・wildcard・tagの指定（`^ ~ * < > = |`、空白、`x` の区切り、`latest`、`next`）を `floating_version` として拒否する。
- path: 空でない、制御文字なし、先頭 `/` なし、バックスラッシュなし、Windowsのドライブ接頭辞なし、`..` の区切りなし。ホストの絶対パスを許さない。ShareManifestは `.git` の区切りも拒否する。
- ChangeSet: v1では `beforeArtifactDigest` と `afterArtifactDigest` を必須とし、前後のartifactの同一性を固定する。`patchDigest` は任意の追加Evidenceで、代わりにはならない。
- scenario: v1に任意scenarioは無い。契約に含まれるscenarioは全て必須。
- requiredCells（Human Decision HD-A4-01、APPROVED）: 必須の軸A1（R0・P0）、A2（R1・P1）、A3（4セル）と、A4が必須の場合の各controlの `evaluationPairs`（BEFORE＝R0＋P0、AFTER＝R1＋P1）のセルの集合和（`deriveRequiredCells`）。各scenarioはrequiredCellsのセルだけに3試行以上を要求する。それ以外のセルの試行数は省略できる。宣言した場合は補足的な宣言（HD-A4-02、APPROVED）で、0以上のsafe integerであること。requiredCells・完全性の要求・判定・PASSの主張には影響せず、ここからrequiredCellsを逆算しない。「常に4セル」とはしない。A4が必須なら各controlに、空でなく重複の無い `evaluationPairs` が必要（未宣言は `evaluation_pairs_missing`、空は `evaluation_pairs_empty`、未知の値は `unknown_evaluation_pair`、重複は `duplicate_evaluation_pair`）。A4のengagement観測と組ごとの評価・集約はCore-2の範囲。
- message-only lint（TA-ACC-07の契約lint部分）: 観測項目に `isExceptionMessage`（必須のboolean）を持たせる。`mode.entry = bug_reproduction` の契約は、`isExceptionMessage=false` の必須観測を1つ以上と、対照を1つ以上持つ。

## 限界
- 入力境界: Core-1のvalidatorが想定する入力は、JSON互換のplainなデータ（`JSON.parse` の結果に相当する値）である。生のJSONテキストそのものは受け取らない。
- duplicate keys cannot be detected after JSON parsing. 公開APIはparse済みの値を受け取るため、生のJSONテキストの重複キーは検出しない。将来、信頼境界で生のJSONテキストを受け取る場合は、parseの前に拒否する必要がある。Core-1で保護済みとは主張しない。
- 任意のJavaScript object（hostileなProxy、副作用のあるtrapやgetterを持つobject等）に対する完全なhardeningは保証しない。Core-1は、untrusted arbitrary JavaScript objectを安全に処理できるとは主張しない。
- Candidateの予約された保護対象パスの検出（S1、`contract_tampering_detected`）は未実装。Core-2に残す。
- RunRecord等のbindingの値の一致（S3、`evidence_binding_mismatch`）、A1〜A4、overall verdict、VerificationReportの自己整合（S2）、Public Verification Summaryの開示検査（TA-ACC-31・44）は未実装。
- 試験はsynthetic fixtureだけを使う。fixtureの `runner_recorded` は仮想的なRunner出力で、実測Evidenceではない。

## Core-2 Stage 1: Gate Layer（S0〜S7）
- 入口: `runGateLayer(input)`。S0〜S7の各段階に `GateResult`（stage、status、findings、limitations）を返す。statusは CLEAR / UNVERIFIED_CONDITION / FAIL_EVIDENCE / NOT_EVALUATED で、軸の判定ではない。軸の判定とoverall verdictは作らない。
- finding: reasonCode・detail（登録簿で組を検査）・scope（S0〜S5はglobal、S6・S7はcell_scoped）・affectedCells・affectedAxes・evidenceReferences（schema path、index、runIdだけで、入力値は写さない）。
- 依存: S1〜S3はS0がCLEARのときだけ、S5〜S7はS0とS4がCLEARのときだけ評価する。そうでなければ NOT_EVALUATED。
- S0・S4: Core-1のvalidatorを1回だけ呼び、契約のissueをruleでS0（schema）とS4（lint）に分ける。
- S1: `.phantom-repro/{contract,verifier,approvals,runs,evidence-policy}/` だけを予約する（HD-G-01）。区切り単位の前方一致で、比較のときだけASCIIの大文字小文字を同一視する（HD-G-16）。元のpathはEvidenceの `subjectPath` に残す。
- S2: 記録された申告（verifierContext）を、`src/policy/verifier-policy.ts` の信頼値（TRUSTED_VERIFIER_IDENTITY、ACTIVE_VERIFIER_POLICYのJCS digest）と比べる（HD-G-02・03）。`checkReportSelfConsistency` は与えられたreportの構造検査だけ（HD-G-09）。実行中のbinary・process・OSの完全性や暗号的真正性は証明しない。
- S3: 共通binding、セル種別ごとのbinding、ProjectRequestのRuntimeProfile ID、Candidateの元入力スナップショット（HD-G-04）、契約承認（`approvalRef` で参照した承認の対象digest・契約版・Verifier版）。
- S5: 対応状態、engagement取得能力、measured入力（`measured_pass_disabled`）、`mappingStatus=UNSUPPORTED`（HD-G-05）。
- S6: 全scenario×requiredCells×試行（完了した記録の異なる試行番号を数える）、必須観測、必須engagement、change application evidence、来歴、実行状態。
- S7: reference_unavailable（HD-G-06）、ChangeSetによる対象artifactの期待値（HD-G-08）、参照のengagement=false、置換の積極的Evidence（HD-G-07）、change application evidenceの中身。
- 理由コードの割り当て（Gate Layerの人間レビューで決定、design.md §9.7 HD-G-11〜19）: `approvalRef` の承認が無い場合は `evidence_incomplete`。`runner_error` は `run_interrupted`。measured PASSが許可されていなければ必ず `unsupported_runtime`＋`measured_pass_disabled`。ContractとChangeSetの対象の不整合は `evidence_binding_mismatch`。契約に無いscenarioの記録は `evidence_binding_mismatch`。参照セルの置換Evidenceは `reference_not_reproducible`。
- S3の状態: IMPLEMENTED_WITH_DEFERRED_APPROVAL_CHECK_VERSION（ApprovalRecord.checkVersionの信頼値は未設計）。
- S0/S4の振り分け: `CONTRACT_SCHEMA_RULES` と `CONTRACT_LINT_RULES` に契約validatorの全ruleを明示する。どちらにも無いruleはprogramming errorとして例外になり、既定の振り分けは無い。
- Verifierの版: `TRUSTED_VERIFIER_IDENTITY.verifierVersion` は `0.3.0`（A3・A4を追加）で、package版と同じ。判定の意味に互換性へ影響する変更をしたら上げる。git commit SHAは版の代わりにしない。

### Gate Layerの限界
- 参照の試行間の挙動の一致（参照の安定性）はNOT_IMPLEMENTED（A1/A2の比較エンジンが必要、HD-G-10）。
- 分身のengagement=falseはA4で扱うため、Gate Layerでは判定しない。
- runner_recordedでない置換Evidenceは積極的Evidenceとして扱わない。
- requiredCells外のセルの記録は補足的なEvidenceで、完全性と判定に影響しない。

## Core-2 Stage 2: A1 / A2 correspondence
- 入口: `evaluateCorrespondence(input)`。Gate Layerを実行し、その結果とA1・A2の結果を返す。A3・A4・overall verdict・VerificationReportは作らない。
- 単位はシナリオ×必須観測項目。参照のdomain外 → 参照の安定性（参照セル内の異なる試行の全組）→ 参照の全試行×分身の全試行、の順に評価する（design.md §9.8）。
- 関係: EXACT（JCSのバイト一致）、STRUCTURAL（キー集合・配列長と順序・葉の種類）、ENUM_EQUIVALENCE（完全一致、または同じ宣言済みの類。類への所属はdomainの一部ではない。HD-S3-01）、NUMERIC_TOLERANCE（`|a-b| <= max(absTol, relTol*max(|a|,|b|))`、追加のepsilonなし、deltaPolicyは読まない）。
- 理由: 分身の不一致は `behavioral_mismatch`、参照の不安定は `reference_not_reproducible`、参照のdomain外は `observation_contract_missing`＋`reference_domain_mismatch`。Gateの理由は作り直さない。
- 前提のgateがCLEARでない軸は NOT_EVALUATED（値を比べず、gateの結果を参照する）。軸の判定への写しは判定の合成の段階（未承認）。
- 結果に観測値を含めない。試行はrunIdで参照する。independenceは出力しない。

## Core-2 Stage 3: A3 delta / A4 control
- 入口: `evaluateAxisLayer(input)`。Gate Layer、A1・A2、A3、A4の軸ごとの結果を返す。overall verdictとVerificationReportは作らない。
- A3（`src/delta/`）: シナリオ×必須観測項目ごとに、R0×R1とP0×P1の全組をdeltaPolicyで分類する。参照側を先に評価し、参照の分類が一つに確定しなければ `reference_not_reproducible`（分身は評価しない）。分身の分類が確定しない、または参照と異なれば `change_mismatch`。deltaPolicy専用のパラメータだけを使い、correspondenceのパラメータは読まない（design.md §9.9）。
- A4（`src/control/`）: 各controlの `evaluationPairs`（BEFORE＝R0×P0、AFTER＝R1×P1）だけを、A1・A2と同じ純粋な比較エンジンで独立に評価する。engagementはrequiredCellsの全セルで扱い、Gateが報告した欠測・来歴不足・参照のfalseはその理由のままUNVERIFIED、分身のhealthyなfalseは `behavioral_mismatch`＋`target_not_engaged`。
- NUMERIC_DELTA_TOLERANCE（HD-S3-02）: 各before→afterの組を、delta専用の許容誤差で独立に UNCHANGED / INCREASED / DECREASED に分類し、分類の一致を見る。限界: 数値の変化量の対応（delta magnitude correspondence）は保証しない。保証するのは変化の分類の対応だけ。変化量を許容誤差つきで比べる必要が出たら、別のdeltaPolicyとして設計する。
- 許容誤差の判定（HD-S3-03）: `withinAbsoluteTolerance(a, b, t)` が `|a−b| <= t` を、減算のoverflowに依存せず正確に判定する（対称、epsilonなし）。A1・A2のNUMERIC_TOLERANCEとA3のNUMERIC_DELTA_TOLERANCEの両方で使う。有限の入力なら、overflowだけを理由に判定不能にしない。
- A4（HD-S3-04）: engagementのEvidenceに問題があるrequired cellを使うcontrolの組は比較しない。そのengagementの結果をFAIL / UNVERIFIEDとして保守的に集約する。
