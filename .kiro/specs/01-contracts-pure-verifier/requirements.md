# Task A 要件: Contracts + Pure Verifier（設計フェーズ・改訂3・Design Closure）
状態: DESIGN_APPROVED（2026-11-02、人間のDesign Closureレビューで承認）。Critical Design Review、Final Design Review、最終人間レビューの決定を反映。Design Closure時点のopen questionは全てCLOSED。Task A Finalizationの受入評価で見つかったOQ-F-01（TA-ACC-07の範囲）は、人間のレビューで全モードへの適用に決まりCLOSED（design.md §9.10）。TA-ACC-27の文言は、承認済みの数値の方針に合わせて明確にした（受入条件の緩和ではない）。
Task A: COMPLETE（Human Final Review: APPROVED、2026-11-02、commit `03ec439c041afd8550b0e35d4e8212e5e64471ae`） / Task A implementation: IMPLEMENTED / Synthetic acceptance: PASS（TA-ACC 45 / 45、tasks.md §4.5） / Baseline R/E: PASS 3・PARTIAL 9・NOT_RUN 1・FAIL 0（tasks.md §4.6） / Runner: NOT_IMPLEMENTED / Generator: NOT_IMPLEMENTED / Isolation Runtime: NOT_IMPLEMENTED / Measured Verification: DISABLED / Real E2E: NOT_RUN / UI: NOT_IMPLEMENTED / Public Verification Summary generation: NOT_IMPLEMENTED / Product safe・correct: NOT_CLAIMED / Implementation authorization: CLOSED（phase `task-a-complete`）。
Task A 0.5.0 Integrity Amendment: APPROVED（External GitHub Review、reviewed commit `632ea35`、GitHub Actions SUCCESS。2026-11-03）（branch `fix/task-a-0.5-integrity`、verifierVersion 0.5.0、TA-ACC-46〜48を追加。2026-11-03）。上の03ec439のTask A Final Reviewの記録は当時のまま残す。 Measured Verification: DISABLED / Real-world correctness: NOT_CLAIMED / Product safe・correct: NOT_CLAIMED。
設計の承認と合成データの受入評価は、製品の完成や実環境でのVerifierの実証を意味しない。新しい実装（Task Bを含む）は人間の新しい承認が必要。
位置づけ: pre-product baseline（tag `kiroween-pre-product-baseline`）より後の製品設計作業。準備資料とは区別する。
根拠: `docs/baseline/` v1.0（受入試験R-xx/E-xx、理由コード）とv1.1（第3〜4節、タスク群A）、人間決定（design.md §0、§9）。
IDの規則: 要件は `TA-REQ-nn`、Task Aで追加する受入IDは `TA-ACC-nn`。既存の受入ID（33件）とTA-ACC-01〜34の意味は弱めない。

## 0. 目的と境界
- 目的: 「何を再現できたと判定するか」「何をPASSにしてはいけないか」を、Runner・Generator・UIより先に固定する。
- 対象: 四セル検証（R0/R1/P0/P1）とEvidence integrityを、独立した純粋ロジックとして設計する。
- 範囲外（設計も実装もしない）: CandidateGenerator、LLM接続、Runner、VM/コンテナ隔離、UI、共有機能（Public Verification Summaryの生成を含む）、AWS、GitHub連携、認証、課金、Java/Python/ブラウザ実行、本番AWS実行、修正結果（fix outcome）の分類、`node-local-process/v1` でのengagementとchange application evidenceの具体的な取得方式（Task B/C）。
  将来の境界として必要な最小限のインターフェースだけ design.md に書く。
- TypeScript interface等の詳細実装は作らない。論理項目と制約だけを定義する。

## 1. 用語
- 参照（Reference）: 利用者の原環境から作る参照用コピー。R0=変更前、R1=変更後。
- 分身（Phantom）: 再現物。P0=変更前、P1=P0に同じChangeSetを適用した変更後。
- 観測（Observation）: Runnerが実行から取得する事実。候補の標準出力やPASS自己申告ではない。
- runner_recorded: Runner生産者としての構造的条件とdigest bindingを満たした記録。Runnerが侵害されていないこと、OS/プロセス境界が信頼できること、暗号的真正性は意味しない。
- healthy（健全）: 必要なEvidenceが揃い、抽出状態がok、来歴がrunner_recordedで、結び付きと整合性の検査を通った状態。
- 判定: 軸ごとの PASS / FAIL / UNVERIFIED / NOT_APPLICABLE と、保守的に合成した overall verdict。表示と報告の主は軸別判定。
- detail: 理由コードを補う、閉じた語彙の補足値。理由コードの代わりにはしない。
- synthetic PASS: evidenceClass=syntheticの入力で得たPASS。Verifierの試験結果であり、製品の実測PASSではない。
- measured PASS: evidenceClass=measuredの入力で得たPASS。RuntimeProfileの取得方式が実装・検証されるまで出さない。

## 2. 要件

### TA-REQ-01 ドメイン契約の定義
9契約（§3.1〜3.9）のそれぞれについて、責務・必須情報・禁止情報・生産者・消費者・検証責務・失敗/不明時の挙動を定義する。共有の境界artifactとして Public Verification Summary（§3.10）も同じ7項目で定義する。
受入: 全てに7項目が存在する。未定義の欄を残さない。

### TA-REQ-02 欠測を成功扱いしない
WHEN 判定に必要な情報が欠けている、または信頼できない、THE Verifier SHALL PASSにしない。
欠測を既定値・空配列・「未実行は成功」に変換しない。不明は不明として保持する。

### TA-REQ-03 四セルモデル
THE system SHALL R0/R1/P0/P1を独立状態のセルとして定義する。
- P1はP0に、R0→R1と同じChangeSetを適用して作る。P1を独立に生成して期待結果を作り分けない。
- P1の導出は、Runnerが記録するchange application evidenceでのみ示せる。Candidateの自己申告だけでは示せない（TA-REQ-17）。
- 各セル×シナリオ×試行は入力・環境・実行状態・観測を独立に持ち、前の状態を引き継がない（R-07）。

### TA-REQ-04 独立に判定する軸
THE Verifier SHALL 次の4軸を、互いの結果から推論せずに独立に判定する。
1. Before correspondence: R0 ↔ P0
2. After correspondence: R1 ↔ P1
3. Delta correspondence: (R0→R1) ↔ (P0→P1)
4. Control / counterfactual: 契約が宣言した対照条件とtarget engagement
不要な軸のNOT_APPLICABLEは、生成前に承認されたReproContractが宣言した場合だけ許す。候補やGeneratorがモードを選んではならない。
同じ例外文字列が出たことだけを、挙動の同値として扱わない。

### TA-REQ-05 判定モデル
THE Verifier SHALL 軸ごとに PASS / FAIL / UNVERIFIED / NOT_APPLICABLE を返し、overall verdict を併せて保持する。
- PASS: 必要な前提とEvidenceが揃い、契約の関係を満たした。
- FAIL: healthyなEvidenceが契約の関係に反する。または候補による保護対象の改変を積極的Evidenceで確認した。
- UNVERIFIED: 比較の根拠自体が信頼できず、PASSもFAILも言えない。
UNVERIFIEDの追加列挙値は作らない。詳細は reasonCode・detail・gate/stage・evidence reference で表す。
overall verdictの合成規則は design.md §4.4。UIと報告では軸別判定を主とする。

### TA-REQ-06 PASS禁止条件
THE Verifier SHALL 次のいずれかがある場合、overallと該当軸をPASSにしない。
P1欠測 / R1の実行エラー（Runnerが実行を完了していない状態） / 必須観測の欠測 / 観測の来歴不足 / 古い入力 / 契約不一致 / Verifier整合性違反 / 未対応のruntimeまたは変更対応 / 試行回数不足 / 対照またはengagement観測の不足 / evidence binding不一致 / artifactの不正 / measured PASSが有効化されていないRuntimeProfile上のmeasured入力。

### TA-REQ-07 理由コード
THE system SHALL 既存baselineの理由コード20個を変更・削除・統合しない。
THE system SHALL 人間決定で採用した6個（`verifier_integrity_failure` / `contract_tampering_detected` / `change_mapping_unsupported` / `evidence_binding_mismatch` / `artifact_invalid` / `target_artifact_mismatch`）を加えた26個を登録簿とする。未知のコードは拒否する。
detailの語彙は閉じた集合とする（design.md §7.3）。以後の理由コードとdetailの追加は、理由を design.md に記載し、人間レビューを経る。

### TA-REQ-08 VerifierとGeneratorの独立
THE Generator SHALL 次を変更できない設計にする: ReproContract / Verifier（コード・設定） / ApprovalRecord / 権威あるRunRecord / Evidence policy。
THE Verifier SHALL Candidateの申告をメタデータとしてのみ扱い、合否の根拠にしない。

### TA-REQ-09 偽候補への耐性（設計）
THE 設計 SHALL 後の実装試験で、次の偽候補を拒否できる構造にする（コードは今回作らない）。
direct throw / 固定の期待出力 / test skip / 依存版の偽装 / 対象実装のmock化 / Evidence捏造。
各偽候補について、検出に使うEvidence、理由コード、検出できない残余リスクを design.md §8 に書く。

### TA-REQ-10 Evidence integrity
- E-01: 一部ログ欠落・試験未実行を成功扱いしない。
- E-02: 表示・成果物・判定が同じ実行とartifact digestに結び付く。
- E-03: 非公開の比較記録を、第三者による独立証明と称さない。
THE VerificationReport SHALL independence、限界、未検証範囲を必須フィールドとして持つ。

### TA-REQ-11 有限Evidenceの明記
THE VerificationReport SHALL 「有限個のtestは、指定されたReproContractに対するEvidenceであり、プログラム全体のequivalence証明ではない」旨と、未検証範囲を必ず含む。
最小3試行は経験的な最小値であり、統計的な信頼度を証明しない旨も含む。
同値、原因同一性、漏洩ゼロ、暗号的真正性、実行環境の完全性を主張しない。

### TA-REQ-12 純粋性と決定性
THE Verifier SHALL 同一の入力から、同一の正規化表現（RFC 8785 JCS）の出力を返す。
入出力・時計・乱数・ネットワーク・環境変数に依存しない。鮮度は時刻ではなくartifact digest bindingで判定する。
Task Aでは時刻による有効期限を導入しない。

### TA-REQ-13 受入試験との追跡可能性
THE 設計 SHALL R-01〜R-10・E-01〜E-03・TA-ACC-01〜45を、要件・設計要素・将来の検証方法に結び付ける（design.md §10）。

### TA-REQ-14 Kiroween適合
THE 作業 SHALL Submission Period中の新規開発としてGit履歴に残し、準備資料と製品作業を区別する。
実測していない結果を成功Evidenceとして扱わない。synthetic PASSを製品の実測PASSとして扱わない。Kiro利用Evidenceは観測した事実だけを記録する。

### TA-REQ-15 未決事項の扱い
PASS条件 / UNVERIFIED条件 / 四セルの意味 / delta比較 / 観測の来歴 / 信頼境界 / 権威あるEvidence源のいずれかが曖昧な場合は実装に進まず、design.md §9 に残す。

### TA-REQ-16 分類軸の独立
THE system SHALL 次の4つの分類を、独立したフィールドとして扱う。一つの分類に統合しない。
- candidateOrigin（Candidate）: human / generated / fixture
- evidenceClass（RunRecord・VerificationReport）: synthetic / measured
- provenanceAssurance（Observation・RunRecord）: runner_recorded / claim / absent
- independence（VerificationReport）: self_run_private / replayable_by_recipient / third_party_verified
あるフィールドに別の分類の値（例: candidateOriginに `measured`）や、廃止した統合値（例: `handmade`、`auto_generated`、`AUTH`）がある入力は不正とし、`artifact_invalid` とする。

### TA-REQ-17 Runnerが記録する変更適用Evidence
THE 設計 SHALL P1の導出を示すchange application evidenceを、Runnerが記録するRunRecordまたはRunner所有のメタデータに持たせる。
Candidateのメタデータだけで、軸2・軸3（R-03、R-10を含む）をPASSにしない。

### TA-REQ-18 比較関係と型の扱い
THE ReproContract SHALL 観測項目ごとに、閉じた集合 EXACT / STRUCTURAL / ENUM_EQUIVALENCE / NUMERIC_TOLERANCE から関係を一つ宣言する。任意の述語やユーザーコードによる比較は禁止する。未知の関係は契約不正。
WHEN 参照と分身の観測がともにhealthyで、契約が同じdomainを要求している、THE Verifier SHALL 分身側の型やdomainの相違を FAIL `behavioral_mismatch` とする。
WHEN healthyな参照の観測が契約の宣言domainの外にある、THE Verifier SHALL UNVERIFIED `observation_contract_missing`（detail=`reference_domain_mismatch`）とする。
UNVERIFIEDは、比較の根拠自体が信頼できない場合に限る（観測の欠測、抽出失敗、来歴不足、契約が関係やdomainを正しく定義していない、artifactの不正、Evidence integrity違反）。

### TA-REQ-19 試行回数と全組合せ評価
THE ReproContract SHALL 必須シナリオ×必須セルごとに3回以上の試行を要求する。3未満を要求する契約は不正とする。
3回は経験的な最小値であり、統計的な信頼度を証明しない。
THE Verifier SHALL 代表値を使わない。
- 軸1・軸2: 参照の全試行×分身の全試行の全組合せが、宣言された関係を満たすことを要求する。
- 参照の安定性: 参照セル内の全試行の組が関係を満たすことを要求する。満たさなければ `reference_not_reproducible`。
- 軸3: R0×R1とP0×P1の全試行の組でdeltaをdeltaPolicy（TA-REQ-29）で分類し、各側で分類が一つに確定することを要求する（design.md §4.7）。参照側を先に評価し、参照側の分類が確定しなければ UNVERIFIED `reference_not_reproducible` とする。分身側の結果で上書きしない。
一度だけ一致した記録をPASSにしない。
補足決定 HD-A4-01: v1では契約に含まれるシナリオは全て必須とする。必須セル（requiredCells）は、必須の軸A1（R0・P0）、A2（R1・P1）、A3（4セル）と、A4が必須の場合の各controlの `evaluationPairs` のセルの集合和とする。試行数3以上はrequiredCellsのセルだけに要求する。不要なセルを暗黙に必須にしない（「常に4セル」としない）。

### TA-REQ-20 対照の十分性（PASS可能な契約の条件）
THE ReproContract SHALL PASS可能であるために、counterfactualまたはneutralの対照を1つ以上、必須のtarget engagement観測を1つ以上宣言する。宣言が無い場合は UNVERIFIED `observation_contract_missing`。
WHEN RuntimeProfileが必須のengagement観測を提供できない、THE Verifier SHALL UNVERIFIED `unsupported_runtime`（detail=`engagement_observation_unavailable`）とする。実行環境の能力不足と契約の宣言不足を混同しない。
対照は契約作成ツールが提案してもよいが、最終的に人間が承認する。対照が十分であることを自動で証明したとは主張しない。
補足決定 HD-A4-01（2026-11-02、Human Decision: APPROVED。design.md §9.6）: A4が必須の場合、各controlは `evaluationPairs`（BEFORE＝R0＋P0、AFTER＝R1＋P1。空でない配列、重複不可、単一セル・状態をまたぐ組・未知の値は不可）を宣言する。有効な宣言が無い契約は UNVERIFIED `observation_contract_missing`。Verifierは評価するセルを推測しない。A4では宣言した組だけを独立に評価し、保守的に集約する。target engagement観測はrequiredCells（TA-REQ-19）の全セルで必要とし、その扱いの意味は変えない。

### TA-REQ-21 対象artifactとmock判定
- `target_was_mocked`（FAIL）は、対象がmock・stub・置換物であることを積極的Evidenceで確認した場合だけ使う。
- `target_artifact_mismatch`（FAIL）は、healthyなRunner Evidenceで、分身セルの対象artifactがReproContractの固定artifactと異なることを確認したが、mockやstubとは確認していない場合に使う。
- P1の変更後artifactがChangeSetどおりでない場合は、`change_mismatch` を優先する。
- engagement観測が欠測・抽出失敗・取得能力なしの場合は UNVERIFIED とする。分身のhealthyかつrunner_recordedなengagementが明示的にfalseの場合は FAIL `behavioral_mismatch`（detail=`target_not_engaged`）とする。
- 参照側の対象artifactが期待と異なる場合、または参照のhealthyなengagementがfalseの場合は、参照の成立失敗として UNVERIFIED `reference_not_reproducible` とする（engagement=falseはdetail=`reference_target_not_engaged`）。
- artifactの違いやengagement=falseだけを理由に `target_was_mocked` を出さない。

### TA-REQ-22 私的Evidenceと公開の境界
- RunRecordは内部・私的なEvidence。公開artifactではない。認証情報や秘密鍵を意図的に収集しない。契約が承認したprivate observationを含む場合がある。
- VerificationReportは私的artifact。公開artifactとして直接exportしない。private observationの値、秘密の元値、その元値のハッシュを含めない。
- 共有用には、VerificationReportから生成する sanitized Public Verification Summary（§3.10）の境界を定義する。生成の実装はTask Aの範囲外。
- ShareManifestは、private VerificationReportのdigestではなく、Public Verification Summaryのdigestを参照する。
- private reportとpublic summaryの内部bindingは、共有機能の設計で扱う。
「raw Evidenceを保持すること」と「秘密を公開しないこと」は別の要件として扱う。

### TA-REQ-23 正規化表現とdigest
THE 設計 SHALL 次のdigest仕様を使う（design.md §2.6）。
- envelope: `{"artifactType": <正確な種別>, "schemaVersion": <正確な版>, "payload": <自身のdigestフィールドを除いたartifactの内容>}`
- digest = SHA-256(UTF-8(JCS(envelope)))。JCSはRFC 8785。
- 文字列表現: `sha256:<小文字の16進数>`。
- 自身のdigestフィールドをdigestの入力に含めない。
- JSON numberは有限のIEEE-754 binary64のみ。NaN・Infinity・-0は禁止。正確な整数の意味が必要な数値はNumber.isSafeIntegerの範囲に限る。それを超える整数等はJSON numberにせず、schemaで正規の10進文字列として表す。
- 数値の観測がこの範囲を扱えない場合、暗黙に丸めない。契約のdomainを不正またはunsupportedとして扱う。
- v1では、整数以外の正確な10進数（exact decimal）の意味は未対応。それを必要とする契約を暗黙に変換せず、契約不正とする。必要になった時点でschema revisionとして設計する。
実装方式とライブラリの選定は実装レビューで決める（依存追加は別承認）。

### TA-REQ-24 ローカル利用と共有
THE system SHALL local-only と shareable で、四セル検証の意味を変えない。
shareableの場合だけ、Public Verification Summary・ShareManifest・開示検査・共有承認を追加する。共有可否を挙動の判定やoverall verdictに混ぜない。

### TA-REQ-25 検証ロジック
THE Verifier SHALL 入力の検証を、外部のruntime validationライブラリを使わない純粋な検証ロジックとして行う。
TypeScriptの型だけで実行時に検証済みとみなさない。
契約が不正な場合は `observation_contract_missing`、契約以外のartifactが不正な場合は `artifact_invalid` とする。`evidence_incomplete` は、有効な実行計画に対するEvidenceの欠測に限る。

### TA-REQ-26 independenceの出力範囲
THE Task AのVerifier SHALL independenceとして `self_run_private` だけを出力する。
`replayable_by_recipient` と `third_party_verified` への昇格は、後段のReplay/Sharing verificationが生成する派生状態とする。Task Aは観測していない独立性を主張しない。

### TA-REQ-27 measured PASSの有効化
THE RuntimeProfile SHALL `measuredPassEnabled` を持つ。初期値はfalseで、engagement観測とchange application evidenceの取得方式が実装・検証され、人間がレビューした後にだけtrueにできる。
WHEN 入力のevidenceClassがmeasuredで、RuntimeProfileの `measuredPassEnabled` がfalse、THE Verifier SHALL PASSにしない（UNVERIFIED `unsupported_runtime`、detail=`measured_pass_disabled`）。
Task AのVerifier実装は、synthetic fixtureに限って後で開始できる（実装承認が別に必要）。synthetic PASSを製品の実測PASSとして扱わない。

### TA-REQ-28 verifier_integrity_failureの範囲
`verifier_integrity_failure` が表すのは、宣言されたVerifierの識別・版の結び付きの不一致、policy digestの不一致、VerificationReportの自己整合の不成立だけである。
実行中のVerifierのバイナリが改ざんされていないことや、実行環境の完全性を証明しない。

### TA-REQ-29 対応関係とdeltaの判定方針の分離
THE ReproContract SHALL 観測項目ごとに、correspondenceRelation（EXACT / STRUCTURAL / ENUM_EQUIVALENCE / NUMERIC_TOLERANCE）と、deltaPolicy（EXACT_CHANGE / NUMERIC_DELTA_TOLERANCE / EQUIVALENCE_CLASS_CHANGE / STRUCTURAL_CHANGE）を独立に宣言する。軸3が必須の場合、deltaPolicyは全ての必須観測項目に必須。
- EXACT_CHANGE: 変更前と変更後がEXACTに一致すればUNCHANGED、それ以外は変化あり。
- NUMERIC_DELTA_TOLERANCE: delta専用の絶対・相対許容誤差を持つ。correspondenceRelationの許容誤差を暗黙に流用しない。
- EQUIVALENCE_CLASS_CHANGE: 変更前と変更後が契約の定めた同じ同値類ならUNCHANGED、異なる類なら変化あり。
- STRUCTURAL_CHANGE: 変更前と変更後の形が同じならUNCHANGED、異なれば変化あり。
observableTypeとdeltaPolicyの許可する組合せは閉じた集合とする（design.md §4.7）。未知のdeltaPolicyや許可されない組合せは契約不正（`observation_contract_missing`）。
「参照と分身が十分に近いか」と「変更前後で変化したか」は別の意味である。correspondenceRelationの許容誤差が広いことで、実際の変更前後の差が消えてはならない。

### TA-REQ-30 セル種別ごとのbinding
THE RunRecord SHALL セル種別に応じたbindingを持つ。
- 共通（全セル）: ReproContract digest / ChangeSet digest / RuntimeProfile digest
- R0・R1: referenceSnapshotDigest
- P0・P1: candidateDigest
- R1・P1: changeApplicationEvidence
R0・R1に架空のCandidate digestを要求しない。P0・P1で参照スナップショットをCandidateの代用にしない。
セル種別に必要なbindingの欠落と、禁止されたbindingの存在は `artifact_invalid`。値が渡されたartifactと一致しない場合は `evidence_binding_mismatch`。S3の結び付き検査はセル種別に応じて行う。

### TA-REQ-31 synthetic fixtureの中のrunner_recorded
THE Task Aの試験 SHALL synthetic fixtureの入力として `runner_recorded` を使える。
synthetic fixtureの中の `runner_recorded` は、仮想的なRunner出力の状態を表し、Verifierの分岐を試験するためのfixture値である。実Runnerが生成したEvidence、measured Evidence、Runnerの真正性の証明を意味しない。
synthetic fixtureではevidenceClass=`synthetic` を必須とする。

## 3. ドメイン契約
共通規則:
- 全artifactは artifactType・schemaVersion・digest（TA-REQ-23）を持つ。digestは自身のdigestフィールドを除いて計算する。
- 必須情報の欠測は不正（invalid）。既定値で補わない。
- 秘密値、認証情報、ホスト絶対パス、秘密の元値のハッシュは、公開されうるartifactに含めない。
- 数値はTA-REQ-23の方針に従う。

### 3.1 ProjectRequest
- 責務: 利用者の意図（入口・用途・許可入力・対象プロファイル）を固定する。
- 必須: requestId / 入口（不具合再現 or 変更比較） / 用途（local-only or shareable） / 許可入力の参照 / 対象RuntimeProfile ID / 入力スナップショットdigest。
- 禁止: 任意のホストパスや未承認の接続先を実行指示に変換する情報 / 秘密・認証情報 / 判定結果 / 共有承認。
- 生産者: UI/CLI（利用者の明示操作）。
- 消費者: Engine（将来）、契約作成、Verifier（モードと用途の確認）。
- 検証責務: 入口×用途の整合、スナップショットdigestの一致。
- 失敗/不明: 不正は `artifact_invalid`。入力変更は `stale_input_snapshot`。用途は四セルの判定に影響しない（TA-REQ-24）。

### 3.2 RuntimeProfile
- 責務: 対応する実行環境と、観測能力を宣言する。
- 必須: profileId / 版 / OS / CPU / ランタイム種別と固定版 / 対応構文・機能 / 依存取得方式 / 隔離条件の宣言 / 対応状態（supported・unsupported・unverified） / 観測能力（engagement観測の可否と方法の識別、change application evidenceの記録可否） / 最小試行数（初期プロファイルは3） / `measuredPassEnabled`（初期値false）。
- 禁止: 未確認のホストを対応済みにする記述 / 浮動する版指定 / ホストの秘密 / 取得方式の検証前に `measuredPassEnabled=true` にすること。
- 生産者: 製品側（人間レビュー済みの定義）。
- 消費者: Verifier（前提ゲート）、Runner、UI。
- 検証責務: 版の固定、列挙値。`unverified` は未対応と同じ扱い。
- 失敗/不明: 不正は `artifact_invalid`。未対応、必須のengagement観測を提供できない場合、measured PASSが無効な場合は `unsupported_runtime`。

### 3.3 ReproContract
- 責務: 何を再現とみなすかを、生成前に固定する。
- 必須: モード（要求する軸と、宣言されたNOT_APPLICABLE軸） / シナリオ集合（全て必須） / 観測項目（observableType・correspondenceRelationとそのパラメータ・deltaPolicyとそのパラメータ（軸3が必須の場合）・domain・抽出方法の識別・disclosure区分） / 正規化規則（許可リスト。故障に有意な項目は正規化不可と宣言） / 対照（counterfactualまたはneutralを1以上。A4が必須なら各対照に `evaluationPairs`） / 必須のtarget engagement観測（1以上） / 試行数（必須シナリオ×必須セルごとに3以上） / 対象依存の固定（名前・版・成果物digest） / 限界の記述 / 承認参照 / digest。
- 禁止: 候補やP系セルから導いた期待値 / 閉じた集合外の関係、任意の述語・ユーザーコード / 例外メッセージ文字列だけに依存する同値定義 / TA-REQ-23の数値方針で表せないdomain / 秘密。
- 生産者: 人間と契約作成ツール（生成前に人間が承認）。
- 消費者: Runner、Verifier、Generator（読取専用）。
- 検証責務: 契約lint（design.md §4.2 S4）。
- 失敗/不明: lint不合格、healthyな参照値が宣言domainの外（detail=`reference_domain_mismatch`）は `observation_contract_missing`。承認後の変更は `approval_stale`。

### 3.4 ChangeSet
- 責務: 変更前後の差と、分身への写像を固定する。
- 必須: 対象依存の識別 / 変更前後の版と成果物digest（またはパッチdigest） / 適用対象範囲 / P1をP0から導く規則（同一変更の適用） / digest。
- 禁止: P1の独立仕様 / 浮動する版指定 / digestの無い版ラベルだけの主張。
- 生産者: 利用者要求とEngineの写像（将来）。
- 消費者: Runner（実体化と適用）、Verifier（写像確認）。
- 検証責務: 変更前後が異なる、写像が分身の宣言範囲を網羅する。
- 失敗/不明: 不正は `artifact_invalid`。写像不能は `change_mapping_unsupported`。実体化失敗は `dependency_materialization_failed`。

### 3.5 Candidate
- 責務: 分身を、判定権限を持たない成果物として運ぶ。
- 必須: candidateId / ファイル集合とdigest / 変換記録（生成側の申告） / 残る制約 / candidateOrigin（human・generated・fixture） / 生成器の識別（参考情報） / 元にした入力スナップショットのdigest（`sourceInputSnapshotDigest`、HD-G-04） / digest。
- 禁止: 合否・PASS申告 / 公開承認 / 予約された保護対象（契約・Verifier・承認・Evidence policy・RunRecord）の同梱・変更 / 観測値 / evidenceClass・provenanceAssurance・independence（Candidateが自分で付けられない）。
- 生産者: CandidateGenerator（人間による手作り・fixtureを含む）。
- 消費者: Runner（実行対象）、Verifier（メタデータのみ）。
- 検証責務: 禁止フィールドの不在、予約された保護対象パスを含まない、candidateOriginの列挙値。
- 失敗/不明: 不正は `artifact_invalid`。保護対象を実際に含む・変更しようとしたことを確認できた場合は `contract_tampering_detected`（FAIL）。原因不明のdigest不一致はFAILにしない（UNVERIFIED）。

### 3.6 RunRecord（内部・私的Evidence）
- 責務: 1回の実行の事実を、Runnerが記録した形で残す。
- 必須: runId / セル（R0・R1・P0・P1） / 試行番号 / シナリオID / セル種別ごとのbinding（TA-REQ-30。共通はcontract・ChangeSet・RuntimeProfileのdigest、R0・R1はreferenceSnapshotDigest、P0・P1はcandidateDigest） / 環境参照（実体化した対象依存の版と成果物digest） / 初期状態再作成の記録 / 実行状態（completed・runtime_preflight_failed・dependency_materialization_failed・interrupted・runner_error・reference_unavailable（参照セルだけ、HD-G-06）） / 観測（正規化前の値、抽出状態ok・extractor_failed・missing、provenanceAssurance） / target engagement観測（true・false） / change application evidence（R1とP1。写像の結果 `mappingStatus` を含む、HD-G-05） / 任意: 対象の置換の積極的Evidence（`targetSubstitution`、HD-G-07） / evidenceClass（synthetic・measured） / 生産者の識別 / digest。
- 禁止: 候補の自己申告をrunner_recordedとして載せること / 正規化済み値だけの記録 / 判定結果 / 意図的に収集した認証情報・秘密鍵 / TA-REQ-23の数値方針に反する値 / セル種別で禁止されたbinding（R0・R1のcandidateDigest、P0・P1のreferenceSnapshotDigest、R0・P0のchangeApplicationEvidence）。
- 生産者: Runnerのみ。Task Aの試験で使う記録は evidenceClass=synthetic。
- 消費者: Verifierのみ（私的領域内）。公開artifactではない。
- 検証責務: 生産者の構造的条件、digest binding、計画に対する完全性。
- 失敗/不明: 不正は `artifact_invalid`。計画に対する欠測は `evidence_incomplete`。来歴不足は `observation_provenance_insufficient`。参照digestの不一致は `evidence_binding_mismatch`。中断は `run_interrupted`。

### 3.7 VerificationReport（私的artifact）
- 責務: 契約に対する軸別判定と、根拠・限界を一つの記録にまとめる。
- 必須: 結び付けたartifact digest一式（contract・ChangeSet・RuntimeProfile・参照スナップショット・Candidate・RunRecord集合・Verifier版とpolicy digest・承認） / 軸別判定（verdict、reasonCode、detail、gate/stage、evidence reference） / 観測項目ごとの比較結果（関係、一致・不一致・比較なし、確定したdelta語彙） / overall verdict / evidenceClass / candidateOrigin / independence（`self_run_private` のみ） / 未検証範囲 / 限界（有限Evidenceと最小試行数の文言を含む） / digest。
- 禁止: private observationの値 / 秘密の元値とそのハッシュ / 失敗・欠測の試行の省略 / 単一の「成功」ラベルだけの提示 / 同値証明や第三者独立証明の主張 / `replayable_by_recipient`・`third_party_verified` / 修正結果の判定 / 公開artifactとしての直接export。
- 生産者: Verifierのみ。
- 消費者: ローカルのUI・CLI、Public Verification Summaryの生成処理（将来）、人間。
- 検証責務: 自己整合（モードが要求する軸が全てある、PASSの軸に根拠参照がある、PASS禁止の理由コードと併存しない）。
- 失敗/不明: 自己整合が成り立たない場合は `verifier_integrity_failure`（UNVERIFIED）。部分的なPASSを出さない。

### 3.8 ShareManifest（shareableのときだけ）
- 責務: 公開・書き出しする物の確定集合を、許可リストで定義する。Task Aでは結び付きの検査だけを扱う。
- 必須: 共有ファイル集合とdigest / 依存と権利情報 / Public Verification Summaryのdigest / 開示検査の結果 / 制約。
- 禁止: private VerificationReportのdigest / RunRecordそのものとそのdigest / runId / 元の秘密値とそのハッシュ / 私的な対応表 / 未承認ログ / 履歴を持つ `.git`。
- 生産者: 共有物の組み立て処理（将来）。
- 消費者: 利用者レビュー、ApprovalRecord。
- 検証責務: 共有方針の存在、Public Verification Summaryと承認対象digestの結び付き。
- 失敗/不明: 方針不在は `share_policy_missing`、禁止情報は `disclosure_violation`、要確認は `disclosure_review_required`。いずれも共有軸の判定で、overall verdictに含めない。

### 3.9 ApprovalRecord
- 責務: 利用者の明示的な承認を、対象の内容に結び付けて残す。種別は契約承認と共有承認。
- 必須: 種別 / 対象digest / 契約版・検査版・Verifier版 / 利用者の明示操作の記録。
- 禁止: 自動生成 / Generatorによる作成・変更 / 永続的な「安全認証」としての扱い / 時刻による有効期限（Task Aでは導入しない）。
- 生産者: 利用者の承認操作のみ。
- 消費者: Verifier（鮮度確認）、共有処理。
- 検証責務: 結び付けたdigestが現在のartifactと一致する。
- 失敗/不明: 不正は `artifact_invalid`。不一致は `approval_stale`。

### 3.10 Public Verification Summary（共有の境界artifact。生成の実装は範囲外）
- 責務: 共有用に、private VerificationReportから公開してよい判定情報だけを選んで新規に構成する。
- 必須: 軸別判定と理由コード・detail / overall verdict / evidenceClass / candidateOrigin / independence / 限界と未検証範囲 / ShareManifestで実際に共有するpublic artifactのdigestだけ / 作成したVerifierの版 / digest。
- ReproContractのdigestは、ReproContract自体を共有対象に含める場合だけ載せられる。
- 禁止: RunRecordのdigest / runId / private evidence reference（試行・観測項目への私的参照） / private observationの値 / private artifactのdigest（参照スナップショット、private VerificationReport、RunRecord、共有しないReproContractなど） / 秘密とそのハッシュ。
- 生産者: 共有物の組み立て処理（将来）。Verifier自身は生成しない。
- 消費者: ShareManifest、受け手、共有承認。
- 検証責務: 禁止項目の不在（共有機能の設計で詳細化）。
- 失敗/不明: 禁止項目を含む場合は `disclosure_violation`。private reportとの内部bindingは共有機能の設計で扱う。

## 4. Task Aの受入ID（既存IDは変更しない）
TA-ACC-01〜34は既存の意味を保つ。改訂2・改訂3では用語と理由コードに合わせて表現を更新した。条件は緩めていない。TA-ACC-12は、healthyなengagement=falseをTA-ACC-29へ分けて明確にした（どちらも `target_was_mocked` を出さない点は同じ）。
| ID | 試験 | 合格条件（将来の実装試験で確認） |
|---|---|---|
| TA-ACC-01 | 欠測の単調性 | PASS入力から必須データを1つ欠いた/壊した入力は、全て非PASS |
| TA-ACC-02 | 純粋性・決定性 | 同一入力で、JCSでバイト一致する同一出力。外部状態に依存しない |
| TA-ACC-03 | 軸の独立性 | A1・A2がPASSでもA3がFAILとなる例、A3がPASSでもA1がFAILとなる例の両方で判定が分かれる |
| TA-ACC-04 | 理由コード登録簿 | 26個（既存20＋採用6）が全て定義され、未知のコードと未知のdetailは拒否される |
| TA-ACC-05 | Evidence種別の分離 | evidenceClass=syntheticの結果をmeasuredとして報告しない。candidateOriginがhuman・fixtureの結果を自動生成の成果として報告しない |
| TA-ACC-06 | digest結び付き | 結び付けた入力の変更は `stale_input_snapshot` / `approval_stale` / `evidence_binding_mismatch` のいずれかで非PASS |
| TA-ACC-07 | メッセージのみの同値を拒否 | 例外メッセージだけが一致する入力はPASSにならない |
| TA-ACC-08 | モード宣言 | NOT_APPLICABLEは生成前に承認された契約が宣言した場合のみ。候補由来の宣言は無効 |
| TA-ACC-09 | 限界の必須化 | 限界・未検証範囲・independenceが無いレポートは不正。`third_party_verified` を出力しない |
| TA-ACC-10 | healthyな型相違 | 参照と分身の観測がともにhealthyで、分身の型/domainが異なる場合は FAIL `behavioral_mismatch` |
| TA-ACC-11 | 来歴不足 | provenanceAssuranceが claim または absent の観測に依存する軸は UNVERIFIED `observation_provenance_insufficient` |
| TA-ACC-12 | engagement観測の欠如とmock判定 | engagement観測の欠測・抽出失敗・取得能力なしでは `target_was_mocked` を出さず、UNVERIFIEDになる |
| TA-ACC-13 | 分類軸の混同を拒否 | 別分類の値や廃止した統合値を持つ入力は `artifact_invalid` で非PASS |
| TA-ACC-14 | evidence binding不一致 | RunRecord等が参照するdigestが渡されたartifactと異なる場合は UNVERIFIED `evidence_binding_mismatch` |
| TA-ACC-15 | 最小試行数 | 試行数3未満の契約は不正。一度だけ一致した記録はPASSにならない |
| TA-ACC-16 | 閉じた関係集合 | 未知の関係、任意述語・ユーザーコードを宣言した契約は不正 |
| TA-ACC-17 | 閉じたdelta語彙 | delta operatorで扱えない入力や、契約が宣言しない型変換はPASSにならない |
| TA-ACC-18 | 対照の十分性 | 対照または必須engagement観測の宣言が無い契約は `observation_contract_missing`、必須engagement観測を提供できないRuntimeProfileは `unsupported_runtime`。いずれもPASSにならない |
| TA-ACC-19 | P1導出のEvidence | Runnerのchange application evidenceが無い場合、軸2・軸3はPASSにならない。Candidateメタデータだけでは足りない |
| TA-ACC-20 | 私的観測の非複製 | private observationの値、秘密の元値とそのハッシュがVerificationReportに現れない |
| TA-ACC-21 | 改変の積極的確認 | 保護対象の改変を積極的Evidenceで確認した場合のみ FAIL `contract_tampering_detected`。原因不明のdigest不一致・staleはUNVERIFIED |
| TA-ACC-22 | 全組合せの関係評価 | 軸1・軸2で、参照の全試行×分身の全試行のうち1組でも関係を満たさなければPASSにならない |
| TA-ACC-23 | 代表値を使わない | 試行の並び順や試行番号を入れ替えても判定が変わらない。deltaで分類が一つに確定しない場合、参照側は UNVERIFIED `reference_not_reproducible`、分身側は（healthyなら）FAIL `change_mismatch` |
| TA-ACC-24 | 不正なartifact | 契約以外のartifactのschema・必須フィールド・列挙値・分類の検証失敗は UNVERIFIED `artifact_invalid`。`evidence_incomplete` を使わない |
| TA-ACC-25 | digestの自己除外 | 自身のdigestフィールドの値を変えてもdigestは変わらない。artifactTypeかschemaVersionが違えば同じpayloadでもdigestが変わる。表現は `sha256:` と小文字16進数 |
| TA-ACC-26 | 禁止数値の拒否 | -0・NaN・Infinityを含むartifactは `artifact_invalid`（契約なら `observation_contract_missing`）。暗黙に丸めない |
| TA-ACC-27 | 安全でない整数 | 正確な整数の意味（exact integer semantics）を持つfield（試行番号 `trialNumber`、試行数 `trials`、`minimumTrials`、`safe_integer` domainとその上下限、その他schemaが整数と定める項目）に、Number.isSafeIntegerの範囲外の値をJSON numberで持つartifactは不正。より大きい正確な整数は、schemaが許可するfieldで正規の10進文字列として表し、それは受理する。一般の数値の観測（domain=`finite_number`）は、有限のbinary64である限り、整数に見えるという理由だけでは拒否しない（例 1e30）。-0・NaN・Infinityは常に不正（TA-ACC-26） |
| TA-ACC-28 | 別artifactはmockではない | 分身の対象artifactが契約の固定と異なるだけのhealthyな記録は FAIL `target_artifact_mismatch` で、`target_was_mocked` ではない。P1でChangeSetどおりでない場合は `change_mismatch` |
| TA-ACC-29 | healthyなengagement=false | healthyかつrunner_recordedでengagement=falseの分身は FAIL `behavioral_mismatch`（detail=`target_not_engaged`）で、UNVERIFIEDではない |
| TA-ACC-30 | independenceの出力範囲 | Task AのVerifierは `replayable_by_recipient` も `third_party_verified` も出力しない |
| TA-ACC-31 | 公開要約の除外項目 | Public Verification Summaryの検査は、RunRecord digest・runId・private evidence reference・private observation・共有しないprivate artifactのdigest・秘密とそのハッシュを含む要約を拒否する（検査の形式のみ。生成の実装は範囲外） |
| TA-ACC-32 | 能力不足と契約不足の区別 | RuntimeProfileが必須engagement観測を提供できない場合は `unsupported_runtime`、契約に宣言が無い場合は `observation_contract_missing` |
| TA-ACC-33 | 参照のdomain外 | healthyな参照値が宣言domainの外の場合は UNVERIFIED `observation_contract_missing`（detail=`reference_domain_mismatch`）で、`reference_not_reproducible` ではない |
| TA-ACC-34 | measured PASSの無効化 | `measuredPassEnabled=false` のRuntimeProfile上のmeasured入力はPASSにならない（`unsupported_runtime`、detail=`measured_pass_disabled`）。synthetic PASSはsyntheticと表示される |
| TA-ACC-35 | R0/R1にCandidate digestを要求しない | candidateDigestを持たないR0・R1の記録は、bindingの観点で有効。R0・R1がcandidateDigestを持つ記録は `artifact_invalid` |
| TA-ACC-36 | P0/P1のcandidateDigest binding | P0・P1のcandidateDigestが渡されたCandidateと一致する記録は有効。一致しない記録は UNVERIFIED `evidence_binding_mismatch` |
| TA-ACC-37 | 誤ったセル種別のbinding | P0・P1で参照スナップショットをCandidateの代用にした記録、P0・P1のreferenceSnapshotDigest、R0・P0のchangeApplicationEvidence、R1・P1のchangeApplicationEvidenceの欠落は、いずれも非PASS |
| TA-ACC-38 | 対応関係とdeltaの許容誤差の独立 | NUMERIC_DELTA_TOLERANCEはdelta専用のパラメータを宣言しなければ契約不正。correspondenceRelationの許容誤差だけを変えても軸3の分類は変わらない |
| TA-ACC-39 | 広い対応関係でもdeltaを隠さない | 対応関係の許容誤差が広く軸1・軸2を満たしても、deltaPolicyで変化を判定した結果が参照と分身で異なれば FAIL `change_mismatch` |
| TA-ACC-40 | synthetic runner_recordedの限定 | synthetic fixtureの `runner_recorded` を使った結果はsyntheticと表示され、measured Evidence・measured PASSとして扱われない |
| TA-ACC-41 | 閉じたdeltaPolicy集合 | 未知のdeltaPolicy、observableTypeと許可されない組合せ、軸3が必須なのにdeltaPolicyが無い契約は `observation_contract_missing` |
| TA-ACC-42 | 参照側delta評価の優先 | 参照側のdelta分類が一つに確定しない場合は、分身側の結果にかかわらず UNVERIFIED `reference_not_reproducible` |
| TA-ACC-43 | 参照のengagement=false | 参照のhealthyなengagement=falseは UNVERIFIED `reference_not_reproducible`（detail=`reference_target_not_engaged`）。参照の対象artifactの違いも UNVERIFIED `reference_not_reproducible` |
| TA-ACC-44 | 公開要約のdigestの範囲 | Public Verification Summaryの検査は、ShareManifestで共有しないartifactのdigest、および共有しないReproContractのdigestを含む要約を拒否する（検査の形式のみ） |
| TA-ACC-45 | requiredCellsの導出（HD-A4-01） | requiredCellsを、必須の軸とA4の `evaluationPairs` の集合和だけから決める。不要なセルを暗黙に必須にしない。A4が必須で有効な `evaluationPairs` が無い契約は `observation_contract_missing` |
| TA-ACC-46 | requiredな試行の初期状態の再作成（0.5.0、Human Decision OQ-B-10・OQ-B-16） | requiredな試行（evidenceClassにかかわらない）で `initialState.recreated=false` の入力はPASSにならず、S6で UNVERIFIED `evidence_incomplete`（rule `initial_state_not_recreated`）。FAIL・`behavioral_mismatch` にしない。`initialState`・`recreated` のschema上の欠落は従来どおり `artifact_invalid`。requiredCellsの外の補足のセルは判定に影響しない |
| TA-ACC-47 | 曖昧なidentityの拒否（0.5.0） | 同じ名前の対象依存を複数宣言したReproContractは `observation_contract_missing`（S7へ届かない）。RunRecord.environment.targetDependenciesの同じ名前、Candidate.filesの同じ正規化path（`./`・空・`.` の区間を除いた形）、runRecordsの同じrunId、同じ（cell、scenarioId、trialNumber）、approvalsの同じ（kind、approvalId）は `artifact_invalid`。最初・最後の項目を黙って選ばない。新しい理由コードは作らない |
| TA-ACC-48 | VerificationReportの内部の整合（0.5.0） | `checkReportSelfConsistency` は、A1〜A4がそれぞれちょうど1回あること（無ければ `axis_missing`）、requiredな軸がNOT_APPLICABLEでないこと、事前承認したNOT_APPLICABLEの軸がNOT_APPLICABLEであること、NOT_APPLICABLE以外の軸から再計算したoverall（FAIL ＞ UNVERIFIED ＞ PASS）とoverallVerdictが一致すること（不一致・overallのNOT_APPLICABLEは `overall_verdict_mismatch`）を確かめ、違えば `verifier_integrity_failure`。正しいdigestで再sealした改変のreportでも同じ |

## 5. 未決事項
design.md §9 を参照。Critical Design Reviewで14件、Final Design Reviewで7件、最終人間レビューで6件が決定され、全てCLOSED。未解決のopen questionは無い（design.md §9.5）。改訂3で設計者が置いた判断（D-01〜05）は、人間がDesign Closureレビューで承認した（design.md §9.4）。Core-1 Commit Gateで、A4のセル範囲を補足決定HD-A4-01として人間が決定した（Human Decision: APPROVED、design.md §9.6）。Core-2 Stage 1（Gate Layer）の開始時に、HD-G-01〜10を人間が決定した（Human Decision: APPROVED、design.md §9.7）。open questionとして残っていない。
