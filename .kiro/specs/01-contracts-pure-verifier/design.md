# Task A 設計: Contracts + Pure Verifier（改訂3・Design Closure）
状態: DESIGN_APPROVED（2026-11-02、人間のDesign Closureレビューで承認）。Critical Design Review（CDR）、Final Design Review（FDR）、最終人間レビューの決定を反映。
Design Closure時点のopen questionは全てCLOSED（§9）。改訂3で設計者が置いた判断D-01〜05は人間が承認した（§9.4）。Task A Finalizationで、受入試験の評価からOQ-F-01（TA-ACC-07の範囲）が見つかり、人間のレビューで決定した（§9.10、CLOSED）。

| 項目 | 状態 |
|---|---|
| Task A Pure Verifier | COMPLETE（Human Final Review: APPROVED、2026-11-02、commit `03ec439c041afd8550b0e35d4e8212e5e64471ae`） |
| Task A 0.5.0 Integrity Amendment | APPROVED（External GitHub Review、reviewed commit `632ea35`、GitHub Actions SUCCESS。2026-11-03）（§9.11、2026-11-03） |
| Task A implementation | IMPLEMENTED（`packages/verifier-core`） |
| Task A synthetic acceptance | PASS（TA-ACC 45 / 45 PASS、synthetic fixtureだけ） |
| Baseline R/E（R-01〜R-10・E-01〜E-03） | PASS 3、PARTIAL 9、NOT_RUN 1、FAIL 0（tasks.md §4.6） |
| Runner | NOT_IMPLEMENTED |
| Generator | NOT_IMPLEMENTED |
| Isolation Runtime | NOT_IMPLEMENTED |
| Measured Verification | DISABLED（`measuredPassEnabled=false`） |
| Real E2E | NOT_RUN |
| UI | NOT_IMPLEMENTED |
| Public Verification Summary generation | NOT_IMPLEMENTED（境界の検査だけを実装） |
| Product safe / correct | NOT_CLAIMED |
| Implementation authorization | CLOSED（phase `task-a-complete`、`productImplementationAuthorized=false`）。新しい実装（Task Bを含む）は人間の新しい承認が必要 |

Task Aの完了は、純粋Verifierの実装と合成データによる受入の完了だけを意味する。Runner・Generator・隔離・measured Evidence・Real E2E・UI・共有の生成は未実装・未実施で、Task Aの完了に含まれない。
設計の承認は、製品の完成やVerifierの実証を意味しない。TA-ACC-01〜44は合格条件の定義であり、合格した結果ではない。

## 0. 改訂記録
- 初版: open question 14件（OQ-01〜14）を含む設計草案。
- 改訂1: CDRの決定でOQ-01〜14を確定し、意味修正5件を反映した。改訂で見つかった論点RQ-01〜07を残した。
- 改訂2（本版）: FDRの決定でRQ-01〜07を確定し、追加の意味修正4件を反映した。主な変更は次のとおり。
  - RuntimeProfileの能力不足（`unsupported_runtime`）と契約の宣言不足（`observation_contract_missing`）を分けた（RQ-01）。
  - 代表値の方式を廃止し、全試行の組合せで評価する方式にした（RQ-02）。
  - healthyな参照値が宣言domainの外の場合を `observation_contract_missing`（detail=`reference_domain_mismatch`）にした（RQ-03）。
  - `artifact_invalid` を追加し、`evidence_incomplete` を有効な計画に対する欠測に限定した（RQ-04）。
  - digestのenvelope、文字列表現、数値の方針を固定した（RQ-05）。
  - VerificationReportを私的artifactとし、共有用のPublic Verification Summaryの境界を定めた。ShareManifestはその要約のdigestを参照する（RQ-06）。
  - engagement観測とchange application evidenceの取得方式をTask B/Cに延期し、それまで `measuredPassEnabled=false` とした（RQ-07）。
  - `target_artifact_mismatch` を追加し、`target_was_mocked` をmock・stub・置換物の積極的Evidenceに限定した（追加修正）。
  - healthyなengagement=falseを FAIL `behavioral_mismatch`（detail=`target_not_engaged`）とし、観測の欠如（UNVERIFIED）と分けた（追加修正）。
  - Task AのVerifierが出力するindependenceを `self_run_private` だけにした（追加修正）。
  - `verifier_integrity_failure` が証明しないことを明記した（追加修正）。
  - 理由コードは26個になった。
- 改訂3（本版・Design Closure）: 最終人間レビューでFQ-01〜06を決定してCLOSEDにし、blockingな意味修正2件と補足1件を反映した。
  - FQ-01〜06の決定を反映した。detailを5個に確定した（§7.3）。
  - RunRecordのbindingをセル種別ごとに分けた。R0/R1はreferenceSnapshotDigest、P0/P1はcandidateDigest、R1/P1はchange application evidence（§5.3、blocking修正1）。
  - 観測項目ごとに、対応関係（correspondenceRelation）と差の判定方針（deltaPolicy）を独立に宣言するようにした。対応関係の許容誤差をdeltaに流用しない（§4.1、§4.7、blocking修正2）。
  - synthetic fixtureの中の `runner_recorded` が意味するものを限定した（§3、§5.1）。
  - 受入IDを `TA-ACC-35〜44` まで追加した。
- 補足決定（2026-11-02、Core-2 Stage 1開始時）: Gate Layer（S0〜S7）の実装に必要で設計に無かった点を、人間がHD-G-01〜10として決定した（§9.7、Human Decision: APPROVED）。A1〜A4とoverall verdictの意味は変えていない。
- 補足決定（2026-11-02、Core-1 Commit Gate）: A4が評価するセルの範囲が曖昧だったため、人間がHD-A4-01を決定した（§9.6、Human Decision: APPROVED）。各controlに `evaluationPairs`（BEFORE / AFTER）を宣言させ、契約のrequiredCellsを必須の軸と `evaluationPairs` の集合和で導く。`TA-ACC-45` を追加した。既存の意味（TA-ACC-01〜44）は弱めていない。大規模な再設計ではない。

## 1. 設計方針と出典
- 出典: baseline v1.0 第8節・第11節（理由コード、受入試験）、v1.1 第3節（契約）・第4節（検証の限界）・第6節（タスク群A）、`.kiro/steering/10-engine-verifier.md`、CDRとFDRの人間決定、RFC 8785（JCS）。
- 方針1: 欠測は成功に変換しない。判定入力は「値」「欠測」「不正」の三状態で扱う。
- 方針2: Verifierは純粋な判定処理。入力は凍結済みのデータ一式、出力はVerificationReport一つ。
- 方針3: 観測は候補ではなくRunnerが作る。候補の出力を判定根拠にしない。
- 方針4: 軸ごとに判定する。overall verdictは保守的な合成結果で、表示と報告の主は軸別判定。
- 方針5: 有限の観測は、指定した契約に対するEvidenceであり、同値の証明ではない。
- 方針6: FAILとUNVERIFIEDを区別する。根拠がhealthyで契約に反すればFAIL、根拠自体が信頼できなければUNVERIFIED。
- 方針7: 代表値を使わない。全試行の組合せで判定し、試行の並び順に依存しない。
- 方針8: 観測していないこと（独立性、真正性、実行環境の完全性）を主張しない。

## 2. アーキテクチャと信頼境界

### 2.1 ゾーン
```text
[人間/UI/CLI]  --承認操作-->  [契約・承認ストア（人間のみ書込）]
                                   |  読取専用
        +--------------------------+-----------------------------+
        v                          v                             v
[CandidateGenerator]         [Runner（将来）]               [Verifier（純粋）]
 未信頼。出力はCandidate     RunRecordの唯一の生産者         入力一式 -> VerificationReport
 のみ                        実行・観測・変更適用を記録
        |                          ^                             |
        +----Candidate------------+                              v
                                              ===== 私的領域（private） =====
                                              VerificationReport（私的artifact）
                                                         |  共有処理（将来・範囲外）
                                              ===== 公開境界 =====
                                              Public Verification Summary -> ShareManifest
```
- Generatorの書込権限: Candidateのファイル集合だけ。
- 契約・承認ストア: 人間の操作経路だけが書ける。
- Runner: Candidateを実行し、RunRecordとchange application evidenceを書く唯一の主体（将来）。
- Verifier: 入力一式を読み取り専用で受け、私的なVerificationReportだけを返す。公開用の要約は作らない。
- 共有処理（将来）: VerificationReportからPublic Verification Summaryを新規に構成する。
- UI/CLI: レポートを表示するだけ。独自に合否を作らない。

### 2.2 権限表（SEC-08の設計への反映）
| 対象 | 作成・変更できる主体 | Generator | Verifier |
|---|---|---|---|
| ReproContract | 人間＋契約作成ツール（承認後は凍結） | 読取のみ | 読取のみ |
| Verifier（コード・設定・Evidence policy） | 開発者（版管理） | 不可 | （自身） |
| ApprovalRecord | 利用者の承認操作のみ | 不可 | 読取のみ |
| RunRecord・change application evidence | Runnerのみ | 不可 | 読取のみ |
| Candidate | Generator・人間・fixture | 作成 | 読取のみ（メタデータ） |
| VerificationReport | Verifierのみ | 不可 | 作成 |
| Public Verification Summary | 共有処理（将来） | 不可 | 作成しない |

予約された保護対象: ReproContract、Verifier、ApprovalRecord、RunRecord、Evidence policy。Candidateのファイル集合にこれらが含まれる、またはこれらを変更しようとする記録があることを確認できた場合だけ、Candidateの改変としてFAILにする（§4.3）。

### 2.3 来歴の保証レベル
- provenanceAssurance（観測・RunRecordごと）:
  - `runner_recorded`: 生産者がRunnerであるという構造的条件と、digest bindingを満たした。
  - `claim`: Runner以外（候補・外部・手入力）の申告。
  - `absent`: 来歴が無い。
- `runner_recorded` が意味しないこと: Runnerが侵害されていないこと、OS/プロセス境界が信頼できること、暗号的真正性。
- 判定に使えるのは `runner_recorded` の観測だけ。`claim` と `absent` に依存する軸はUNVERIFIED `observation_provenance_insufficient`。
- 署名・鍵・プロセス隔離による真正性の強化はTask B以降。

### 2.4 この設計が保証しないこと
- プロセスを分けても、観測の真正性は保証されない（v1.1 §4.2）。Runnerの記録自体が偽装されると、Verifierは見抜けない。
- `verifier_integrity_failure` が検出するのは、宣言されたVerifierの識別・版の結び付きの不一致、policy digestの不一致、VerificationReportの自己整合の不成立だけ。このコードが出ないことは、実行中のVerifierのバイナリが改ざんされていないことや、実行環境の完全性を意味しない。
- 有限の試験で、あらゆる悪意ある候補を見抜けるとは主張しない。
- 最小3試行は経験的な最小値で、統計的な信頼度を証明しない。

### 2.5 純粋性と入力検証
- 入力: VerificationInput（ReproContract、ChangeSet、RuntimeProfile、参照スナップショットのdigest（referenceSnapshotDigest。承認済みの入力スナップショット）、Candidateのメタデータ、RunRecord集合、ApprovalRecord集合、Verifier版とpolicy）。
- 出力: VerificationReport（JCSで正規化した表現）。
- 禁止: I/O、時計、乱数、環境変数、ネットワーク、可変なグローバル状態。時刻は記録用の値として保持してもよいが、判定には使わない。
- 鮮度はartifact digest bindingで判定する。時刻による有効期限は導入しない。将来、共有承認等に期限が必要になった場合は別の要件として追加する。
- 入力検証は外部のruntime validationライブラリを使わず、純粋な検証ロジックで行う。TypeScriptの型だけで実行時に検証済みとはみなさない。実装方式は実装レビューで決める。

### 2.6 正規化表現とdigest（RQ-05）
#### envelopeと計算
```text
envelope = {
  "artifactType":  <artifactの正確な種別。例 "ReproContract">,
  "schemaVersion": <正確なschema版>,
  "payload":       <artifactの内容から、自身のdigestフィールドを除いたもの>
}
digest = SHA-256( UTF-8( JCS(envelope) ) )
文字列表現 = "sha256:" + 小文字の16進数64桁
```
- domain separation: artifactTypeとschemaVersionをenvelopeに含める。同じpayloadでも、種別か版が違えばdigestは違う。
- 自己除外: 自身のdigestフィールドはpayloadに含めない。payloadの中にある、他のartifactへのdigest参照は含める。
- 文字列表現: `sha256:` 以外の接頭辞、大文字の16進数、桁数の違いは不正（`artifact_invalid`）。
- JCS（RFC 8785）はI-JSONを前提とする。重複したオブジェクトキー、対になっていないサロゲートを含む文字列は不正。

#### JSON numberの方針
- 有限のIEEE-754 binary64だけを許す。NaNとInfinityは禁止。
- -0は禁止。JCSは-0を `0` と出力するため、許すと値が黙って変わる。
- 正確な整数の意味が必要な数値（試行番号、回数、schemaが整数と定める項目）は、Number.isSafeIntegerの範囲に限る。
- それを超える整数等はJSON numberにせず、schemaで正規の10進文字列として表す。整数の正規形は `0`、または `-` を任意に付けた先頭が0でない数字列（`+`、先頭の0、`-0` は不正）。
- 数値の観測がこの範囲を扱えない場合、暗黙に丸めない。
  - 契約がこの方針で表せないdomain（例: numeric型で安全でない整数）を宣言している → 契約不正（`observation_contract_missing`）。
  - RunRecord等がこの方針に反する値を含む → `artifact_invalid`。Runnerが値を丸めてnumberにしたことが分かれば、その記録は使わない。
  - RuntimeProfileがその値を記録できない → `unsupported_runtime`。
- 10進文字列で表した値は、correspondenceRelationをEXACT、deltaPolicyをEXACT_CHANGEに限る。NUMERIC_TOLERANCEとNUMERIC_DELTA_TOLERANCEは適用しない（宣言すれば契約不正）。
- v1では、整数以外の正確な10進数（exact decimal）の意味は未対応。それを必要とする契約は暗黙に変換せず、契約不正（`observation_contract_missing`）とする。必要になった時点でschema revisionとして設計する（FQ-03）。
- 実装方式とライブラリ選定は実装レビューで決める（依存追加は別承認）。

## 3. 分類の独立とindependence
4つの分類は独立したフィールドで、互いに値を共有しない。
| 分類 | 値 | 付与する場所 | 付与する主体 | 意味 |
|---|---|---|---|---|
| candidateOrigin | human / generated / fixture | Candidate | Candidateの作成経路 | 分身を誰が作ったか |
| evidenceClass | synthetic / measured | RunRecord、VerificationReport | Runner（合成試験では試験の作成者） | 実際の実行の記録か、合成された記録か |
| provenanceAssurance | runner_recorded / claim / absent | 観測、RunRecord | Verifierが構造から判定 | 記録の来歴の保証レベル（§2.3） |
| independence | self_run_private / replayable_by_recipient / third_party_verified | VerificationReport、Public Verification Summary | Task Aは `self_run_private` のみ。他は後段の派生状態 | 検証の独立性（§5.4） |

- 不正な入力: あるフィールドに別の分類の値がある（例: candidateOrigin=`measured`）。廃止した統合値がある（`handmade`、`auto_generated`、`AUTH`、`CLAIM`、`ABSENT`）。CandidateがevidenceClass・provenanceAssurance・independenceを自分で付けている。いずれも `artifact_invalid`（§4.2 S0）。
- レポートのevidenceClass: 入力のRunRecordが全てmeasuredの場合だけmeasured。1件でもsyntheticならsynthetic。分類を強めない。
- synthetic fixtureの中の `runner_recorded`: Task Aの試験入力として使える。これは仮想的なRunner出力の状態を表し、Verifierの分岐を試験するためのfixture値である。実Runnerが生成したEvidence、measured Evidence、Runnerの真正性の証明を意味しない。synthetic fixtureではevidenceClass=`synthetic` を必須とする。結果は必ずsyntheticと表示し、実測の成功率に混ぜない（TA-ACC-40）。
- candidateOriginがhumanやfixtureの結果を、自動生成の成果として数えない。Verifierはこの値を判定に使わず、レポートへ写すだけ。
- independence: Task AのVerifierは `self_run_private` だけを出力する。`replayable_by_recipient` と `third_party_verified` は、後段のReplay/Sharing verificationが生成する派生状態。Task Aは観測していない独立性を主張しない。

## 4. 四セルモデルと判定

### 4.1 セル、観測、比較関係

#### セル
| セル | 意味 | 由来 | 期待する対象artifact |
|---|---|---|---|
| R0 | reference before | 利用者が用意した参照スナップショット | ChangeSetの変更前（＝契約の固定） |
| R1 | reference after | R0にChangeSetを適用（Runnerが記録） | ChangeSetの変更後 |
| P0 | phantom before | Candidate | ChangeSetの変更前（＝契約の固定） |
| P1 | phantom after | P0に同じChangeSetを適用（Runnerが記録。独立生成しない） | ChangeSetの変更後 |

- 各セル×シナリオ×試行は独立の実行。初期状態を毎回再作成し、その記録をRunRecordに持つ（R-07）。
- 実行状態: Runnerが実行を完了した場合だけ `completed`。プログラムが例外で終わった場合も、Runnerが記録を完了していれば `completed` で、例外は観測として扱う。`runtime_preflight_failed`、`dependency_materialization_failed`、`interrupted`、`runner_error` は実行が完了していない状態で、そのセルを判定に使わない。

#### 観測項目
契約が観測項目ごとに宣言する: observableType（presence・numeric・categorical・structural）、correspondenceRelationとそのパラメータ、deltaPolicyとそのパラメータ（軸3が必須の場合は必須）、domain、抽出方法の識別、disclosure区分（private・safe）、必須か否か。
correspondenceRelationとdeltaPolicyは独立に宣言する。「参照と分身が十分に近いか」と「変更前後で変化したか」は別の意味であり、一方の宣言から他方を導かない。
観測の抽出状態は `ok`・`extractor_failed`・`missing` の3つ。`ok` 以外は欠測として扱う。
例外メッセージ文字列は観測項目にできるが、それだけを根拠にした対応は不十分（TA-ACC-07）。契約lintは、全てのモード（bug_reproduction・change_comparison）で、必須の観測項目が全て例外メッセージである契約を `observation_contract_missing`（rule `message_only_observation`）とする。任意のメッセージ以外の観測項目だけでは足りず、必須のメッセージ以外の観測項目が1件以上要る（OQ-F-01、§9.10）。不具合モードでは、加えて対照を要求する。

#### 対応関係（correspondenceRelation）
参照と分身が十分に近いかを判定する。軸1・軸2・軸4と参照セル内の安定性検査で使う。軸3のdelta判定には使わない（§4.7のdeltaPolicyを使う）。
閉じた宣言型の集合だけを許す。任意の述語、ユーザーコード、正規表現による比較は禁止。未知の関係は契約不正。
JSONの値: null、真偽値、§2.6の方針を満たす数値、文字列、配列、オブジェクト。
| 関係 | パラメータ | 入力domain | 比較規則 |
|---|---|---|---|
| EXACT | なし | JSONの値すべて | 両者のJCS表現がバイト一致する |
| STRUCTURAL | なし | JSONの値すべて | 形が一致する。オブジェクトはキー集合と各値の形、配列は長さと順番どおりの各要素の形、葉は型の種類（null・真偽値・数値・文字列）だけ。葉の値は比べない |
| ENUM_EQUIVALENCE | 同値類の一覧（各類にID、要素はJSONの値。類どうしは素） | 一覧のいずれかの類に属する値 | 両者が同じ類に属する |
| NUMERIC_TOLERANCE | 絶対許容誤差 absTol と相対許容誤差 relTol（いずれも0以上の有限値）。少なくとも一方を宣言 | 有限の数値（10進文字列は含まない） | `|a-b| <= max(absTol, relTol * max(|a|, |b|))`。宣言していない方は0とする |
- パラメータが不正（ENUMの類が重なる、許容誤差が負など）な契約は不正。
- ENUM_EQUIVALENCEの修正（HD-S3-01、§9.9）: 同値類への所属はdomainの一部ではない。値は (1) 宣言domainを満たすか、(2) 正規形で完全一致すれば対応、(3) 一致しなければ同じ宣言済みの類に属するときだけ対応、の順で判定する。上の表の「入力domain」の記述はこの決定で置き換えた。
- observableTypeと関係の組合せ: presenceはEXACT、numericはEXACTかNUMERIC_TOLERANCE、categoricalはEXACTかENUM_EQUIVALENCE、structuralはSTRUCTURALかEXACT。これ以外は契約不正。

#### 正規化
契約の許可リストにある規則だけを、Verifierが生の観測に適用する。Runnerや候補が正規化済みの値を渡す経路は無い（R-06）。故障に有意な項目は正規化不可と宣言され、正規化規則がそれを隠すと契約lint不合格。

#### 値の比較（参照の1試行と分身の1試行の組）
両方の観測がhealthy（`ok` かつ `runner_recorded`）の場合:
| 状況 | 結果 | 理由コード |
|---|---|---|
| 参照の値が契約の宣言domainの外（RQ-03） | UNVERIFIED | `observation_contract_missing`（detail=`reference_domain_mismatch`） |
| 参照はdomain内、分身がdomainの外（型の違いを含む） | FAIL | `behavioral_mismatch` |
| 両者domain内で、関係を満たさない | FAIL | `behavioral_mismatch` |
| 両者domain内で、関係を満たす | 一致 | なし |
どちらかがhealthyでない場合はUNVERIFIEDで、理由は §4.3 に従う。
`reference_not_reproducible` は、参照の実行不能・不安定・参照の成立失敗に使い、domainの外には使わない。

### 4.2 段階（ゲート）
| 段階 | 検査 | 影響範囲 |
|---|---|---|
| S0 入力検証 | 全artifactの必須・禁止フィールド、列挙値、分類の独立（§3）、digestの形式と数値の方針（§2.6）、RunRecordのセル種別ごとの必須・禁止binding（§5.3） | 不正なartifactに依存する全軸 |
| S1 保護対象 | Candidateが予約された保護対象を含む・変更しようとした記録 | overall（積極的に確認できればFAIL） |
| S2 Verifier整合性 | 宣言されたVerifierの識別・版とpolicy digestが入力と一致（§2.4の範囲） | 全軸 |
| S3 結び付き | RunRecordの共通binding（契約・ChangeSet・RuntimeProfile）と、セル種別ごとのbinding（R0/R1はreferenceSnapshotDigest、P0/P1はcandidateDigest）が、渡されたartifactと一致（§5.3）。承認と入力スナップショットの一致 | 全軸（不一致の対象に依存する範囲） |
| S4 契約lint | 閉じたcorrespondenceRelationの集合とパラメータ、閉じたdeltaPolicyの集合とパラメータ（軸3が必須なら全必須観測項目に宣言）、observableTypeとの組合せ、requiredCellsの各セルで試行数3以上、対照1以上（A4が必須なら各controlに有効な `evaluationPairs`）、必須engagement観測の宣言1以上、正規化の制限、NOT_APPLICABLEの宣言、メッセージ以外の観測、数値の方針で表せるdomain | 全軸（契約はPASS不可能） |
| S5 対応範囲 | RuntimeProfileがsupported、必須のengagement観測を提供できる、measured入力なら `measuredPassEnabled=true`、ChangeSetの写像が全範囲で成立 | 全軸 |
| S6 完全性と来歴 | 計画（シナリオ×セル×試行×観測）を全て網羅、実行状態がcompleted、観測がok、provenanceAssuranceがrunner_recorded、R1・P1のchange application evidenceがある | 該当セルに依存する軸 |
| S7 参照の成立と対象artifact | 参照セル内の全試行の組が関係を満たす、参照のengagementがtrue、各セルの対象artifactが期待（§4.1の表）と一致 | 該当セルに依存する軸 |
| S8 軸評価 | A1〜A4（§4.5〜4.8） | 各軸 |
| S9 合成 | overall verdict（§4.4） | overall |

S0〜S5で全体的な不成立があれば、軸評価に進まず全軸をUNVERIFIEDにする（S1の積極的な確認はFAIL）。S6・S7の不成立は、そのセルに依存する軸だけに影響する。各UNVERIFIEDとFAILに、理由コード・detail（該当する場合）・段階・evidence referenceを付ける。

軸が依存するセル:
- A1: R0、P0
- A2: R1、P1（R1・P1のchange application evidenceを含む）
- A3: R0、R1、P0、P1（R1・P1のchange application evidenceを含む）
- A4: 各controlの `evaluationPairs` が宣言した組（BEFORE＝R0・P0、AFTER＝R1・P1）のセルと、そのセルのengagement観測（HD-A4-01）。Verifierはセルを推測しない

requiredCells（HD-A4-01）: 契約全体の必須セルは、必須の軸A1〜A3のセルと、A4が必須の場合の各controlの `evaluationPairs` のセルの集合和とする。「常に4セル」とする省略はしない。requiredCellsに含まれないセルは必須にしない。

### 4.3 不成立と理由コードの対応
| 不成立の内容 | 結果 | 理由コード（detail） | 段階 |
|---|---|---|---|
| 契約が不正（lint不合格、A4が必須なのに有効な `evaluationPairs` が無い（未宣言・空・重複・未知の値）、未知のcorrespondenceRelation、未知のdeltaPolicy、パラメータ不正、observableTypeとの組合せ不正、軸3が必須なのにdeltaPolicyが無い、試行数3未満、対照の宣言なし、必須engagement観測の宣言なし、数値の方針で表せないdomain、exact decimalが必要なdomain） | UNVERIFIED | `observation_contract_missing` | S0/S4 |
| 契約以外のartifactが不正（schema、必須フィールド、列挙値、分類の混同、digestの形式、禁止数値、セル種別に合わないbindingフィールド、セル種別に必要なbindingの欠落） | UNVERIFIED | `artifact_invalid` | S0 |
| Candidateが保護対象を含む・変更しようとしたことを積極的に確認 | FAIL | `contract_tampering_detected` | S1 |
| 宣言されたVerifierの識別・版、policy digestの不一致、レポートの自己整合の不成立 | UNVERIFIED | `verifier_integrity_failure` | S2 |
| RunRecordの共通binding、またはセル種別ごとのbinding（referenceSnapshotDigest・candidateDigest）が、渡されたartifactと異なる | UNVERIFIED | `evidence_binding_mismatch` | S3 |
| 承認のdigestが現在の対象と異なる | UNVERIFIED | `approval_stale` | S3 |
| 入力スナップショットが変わった | UNVERIFIED | `stale_input_snapshot` | S3 |
| RuntimeProfileが未対応・未確認 | UNVERIFIED | `unsupported_runtime` | S5 |
| RuntimeProfileが必須のengagement観測を提供できない（RQ-01） | UNVERIFIED | `unsupported_runtime`（`engagement_observation_unavailable`） | S5 |
| measured入力で `measuredPassEnabled=false`（RQ-07） | UNVERIFIED | `unsupported_runtime`（`measured_pass_disabled`） | S5 |
| ChangeSetの写像不能 | UNVERIFIED | `change_mapping_unsupported` | S5 |
| 有効な計画に対する試行・観測・change application evidenceの欠測、抽出失敗、engagement観測の欠測 | UNVERIFIED | `evidence_incomplete` | S6 |
| 来歴が runner_recorded でない | UNVERIFIED | `observation_provenance_insufficient` | S6 |
| 実行前確認の失敗 / 依存の実体化失敗 / 中断 | UNVERIFIED | `runtime_preflight_failed` / `dependency_materialization_failed` / `run_interrupted` | S6 |
| 参照セルの実行不能、参照の試行が互いに対応関係を満たさない（不安定）、参照の対象artifactが期待と異なる（FQ-01）、R1の変更適用記録が参照スナップショットとChangeSetに対応しない | UNVERIFIED | `reference_not_reproducible` | S7 |
| 参照のhealthyなengagementがfalse（FQ-05） | UNVERIFIED | `reference_not_reproducible`（`reference_target_not_engaged`） | S7 |
| 参照環境が用意できない | UNVERIFIED | `reference_unavailable` | S7 |
| healthyな参照値が宣言domainの外 | UNVERIFIED | `observation_contract_missing`（`reference_domain_mismatch`） | S8 |
| 対象依存artifactの版・digestが記録されていない | UNVERIFIED | `external_dependency_unverified` | S7 |
| P0の対象artifactが契約の固定と異なることをhealthyなRunner Evidenceで確認したが、mock・stubとは確認していない | FAIL | `target_artifact_mismatch` | S7 |
| 分身の対象がmock・stub・置換物であることを積極的Evidenceで確認 | FAIL | `target_was_mocked` | S7 |
| P1の変更後artifactがChangeSetどおりでない、またはRunnerの記録がP1は同一変更由来でないことを示す | FAIL | `change_mismatch` | S7/A2/A3 |
| 分身のhealthyかつrunner_recordedなengagementがfalse | FAIL | `behavioral_mismatch`（`target_not_engaged`） | A4 |
| healthyな観測が契約の関係に反する（分身の型・domainの相違を含む） | FAIL | `behavioral_mismatch` | A1/A2/A4 |
| healthyな記録で、deltaの分類が参照と分身で異なる、または分身側で分類が一つに確定しない | FAIL | `change_mismatch` | A3 |
| 参照側でdeltaの分類が一つに確定しない（分身側の結果で上書きしない。FQ-04） | UNVERIFIED | `reference_not_reproducible` | A3 |

優先順位:
- 積極的に確認した改変（`contract_tampering_detected`）は、digest不一致や古さより優先する。原因不明のdigest不一致や古さは、Candidateの攻撃と推測せずUNVERIFIEDにする。
- P1の対象artifactの違いは、`target_artifact_mismatch` より `change_mismatch` を優先する。
- `target_was_mocked` は、artifactの違いやengagement=falseだけでは出さない。

### 4.4 overall verdictの合成
対象は、契約のモードが要求する軸（required axis）。
1. Candidateの改変を積極的に確認した（S1） → FAIL。
2. required axisに、healthyなFAILが1件以上 → FAIL。
3. FAILが無く、required axisにUNVERIFIEDが1件以上 → UNVERIFIED。
4. required axisがすべてPASS → PASS。
- NOT_APPLICABLEとして除外できるのは、生成前に承認された契約が宣言した軸だけ。宣言の無いNOT_APPLICABLEは無効で、その軸はUNVERIFIED `observation_contract_missing`。
- S7でFAILになったセル（`target_artifact_mismatch`、`target_was_mocked`、`change_mismatch`）は、そのセルに依存するrequired axisのhealthyなFAILとして数える。
- healthyなFAILは、他の軸がUNVERIFIEDでも隠さない。
- 共有可否はoverall verdictに含めない。
- UIと報告では軸別判定を主とし、overall verdictは補助として示す。
- 軸の中の集約も同じ規則を使う: シナリオ×観測項目の単位で、healthyなFAILが1件でもあればFAIL、無くてUNVERIFIEDがあればUNVERIFIED、全てPASSならPASS。

### 4.5 軸1: Before correspondence（R0 ↔ P0、全組合せ）
- 対象: 全必須シナリオ×必須観測項目。
- 前提: R0がS6・S7を通過。P0がS6・S7を通過。
- 判定: 各（シナリオ、観測項目）について、R0の全試行×P0の全試行の全ての組が、宣言された関係を満たすこと。各組の比較は §4.1 の表に従う。
- 1組でもhealthyな不一致があれば FAIL `behavioral_mismatch`。一度の一致では対応としない。
- 代表値を使わない。試行の並び順や番号を変えても判定は変わらない（TA-ACC-23）。

### 4.6 軸2: After correspondence（R1 ↔ P1、全組合せ）
- 軸1と同じ手順を、R1の全試行×P1の全試行に適用する。
- 前提に追加: R1とP1のchange application evidence（§5.5）がrunner_recordedで存在し、P1がP0のCandidate digestとChangeSet digestから導かれたことを示す。
- R1の実行がcompletedでない場合はUNVERIFIED。R1の結果が例外であっても、Runnerが記録を完了し、契約がその観測を宣言していれば通常どおり評価する。
- Runnerの記録が、P1は同一変更由来でないことを示す場合は FAIL `change_mismatch`。記録が無ければ UNVERIFIED `evidence_incomplete`。

### 4.7 軸3: Delta correspondence（全組合せ、deltaPolicyで判定）
- 軸1・軸2の結果から導かず、独立に判定する（TA-ACC-03）。
- 「変更前後で変化したか」は、観測項目のdeltaPolicyだけで判定する。correspondenceRelationとそのパラメータ（許容誤差・同値類）をdeltaに流用しない。対応関係の許容誤差が広くても、実際の変更前後の差を消さない（TA-ACC-38、39）。

#### deltaPolicy（閉じた集合）
未知のdeltaPolicyは契約不正（`observation_contract_missing`）。
| deltaPolicy | パラメータ | 入力domain | UNCHANGEDの判定（1組＝変更前の1試行と変更後の1試行） |
|---|---|---|---|
| EXACT_CHANGE | なし | JSONの値すべて | 前後のJCS表現がバイト一致すればUNCHANGED。それ以外は変化あり |
| NUMERIC_DELTA_TOLERANCE | delta専用の deltaAbsTol と deltaRelTol（いずれも0以上の有限値）。少なくとも一方を宣言 | 有限の数値（10進文字列は含まない） | `|after-before| <= max(deltaAbsTol, deltaRelTol * max(|before|, |after|))` ならUNCHANGED。宣言していない方は0。correspondenceRelationの許容誤差は使わない |
| EQUIVALENCE_CLASS_CHANGE | delta専用の同値類の一覧（各類にID、要素はJSONの値。類どうしは素） | 一覧のいずれかの類に属する値 | 前後が同じ類に属せばUNCHANGED。異なる類なら変化あり。correspondenceRelationの同値類は使わない |
| STRUCTURAL_CHANGE | なし | JSONの値すべて | 前後の形（§4.1のSTRUCTURALと同じ形の定義）が同じならUNCHANGED。異なれば変化あり |
- パラメータが不正（許容誤差が負、類が重なる、パラメータの欠落）な契約は不正。correspondenceRelationのパラメータを暗黙に補うことはしない。

#### observableTypeとdeltaPolicyの組合せ（閉じた集合）と語彙
「変化あり」のときの語彙は、observableTypeが決める。
| observableType | 許可するdeltaPolicy | 語彙 | 変化ありのときの語彙値 |
|---|---|---|---|
| presence | EXACT_CHANGE | UNCHANGED / APPEARED / DISAPPEARED | 不在→存在はAPPEARED、存在→不在はDISAPPEARED |
| numeric | EXACT_CHANGE、NUMERIC_DELTA_TOLERANCE | UNCHANGED / INCREASED / DECREASED | 後が大きいとINCREASED、小さいとDECREASED |
| categorical | EXACT_CHANGE、EQUIVALENCE_CLASS_CHANGE | UNCHANGED / CHANGED | CHANGED |
| structural | STRUCTURAL_CHANGE、EXACT_CHANGE | UNCHANGED / CHANGED | CHANGED |
これ以外の組合せは契約不正（`observation_contract_missing`）。

#### 例（意味の確認用）
correspondenceRelation=NUMERIC_TOLERANCE（absTol=10）、deltaPolicy=EXACT_CHANGEの数値観測で、R0=1、R1=5、P0=1、P1=1とする。軸1（1と1）と軸2（5と1、差は10以内）は対応関係を満たす。軸3では C_R＝{INCREASED}、C_P＝{UNCHANGED} なので FAIL `change_mismatch`。広い対応関係の許容誤差で、参照の変化が消えることはない。
- 手順（各必須シナリオ×必須観測項目）:
  1. 参照側の分類集合 C_R＝{ 分類(r0, r1) | r0 ∈ R0の全試行, r1 ∈ R1の全試行 }。
  2. 分身側の分類集合 C_P＝{ 分類(p0, p1) | p0 ∈ P0の全試行, p1 ∈ P1の全試行 }。
  3. C_Rの要素が1つでない → UNVERIFIED `reference_not_reproducible`。参照側を先に評価し、分身側のdelta評価の結果で上書きしない（FQ-04）。
  4. C_Rが1つで、healthyなEvidenceのもとC_Pの要素が1つでない → FAIL `change_mismatch`。
  5. 両側が1つずつで、同じ語彙値 → その単位はPASS。異なる語彙値 → FAIL `change_mismatch`。
- 変化しない対照組（C_R＝{UNCHANGED}）では、C_Pも{UNCHANGED}であること。分身が勝手に変化を作らない。元の回帰・改善を分身が失っていないこと（R-03）。
- deltaPolicyで扱えない入力（deltaPolicyの入力domainの外の値、契約が宣言しない型変換、10進文字列へのNUMERIC_DELTA_TOLERANCE）はPASSにしない（TA-ACC-17）。参照側のhealthyな値がdomainの外なら UNVERIFIED `observation_contract_missing`（`reference_domain_mismatch`）、分身側なら FAIL `change_mismatch`。
- どれかのセルがS6・S7を通過しない場合、軸3はUNVERIFIED（他の軸の結果で補わない）。
- 代表値を使わない。

### 4.8 軸4: Control / counterfactual
- PASS可能な契約の条件:
  - counterfactualまたはneutralの対照が1つ以上（S4）。
  - 必須のtarget engagement観測の宣言が1つ以上（S4。無ければ `observation_contract_missing`）。
  - RuntimeProfileがその観測を提供できる（S5。できなければ `unsupported_runtime`）。
- 対照の種類（論理）:
  - counterfactual: 入力を変えると参照の結果が変わる条件。分身も同様に変わること（固定出力・直書き例外の検出）。
  - neutral: 故障が起きないはずの入力。分身が例外を出さないこと。
- target engagement: 実行中に、期待する対象artifactがロード・呼び出されたことをRunnerが記録する（true・false）。
| 状態 | 参照側 | 分身側 |
|---|---|---|
| 観測が欠測・抽出失敗 | UNVERIFIED `evidence_incomplete` | UNVERIFIED `evidence_incomplete` |
| RuntimeProfileに取得能力が無い | UNVERIFIED `unsupported_runtime`（`engagement_observation_unavailable`、S5） | UNVERIFIED `unsupported_runtime`（`engagement_observation_unavailable`、S5） |
| 来歴がrunner_recordedでない | UNVERIFIED `observation_provenance_insufficient` | UNVERIFIED `observation_provenance_insufficient` |
| healthyでtrue | 参照の成立条件を満たす | engagementの条件を満たす |
| healthyでfalse | UNVERIFIED `reference_not_reproducible`（detail=`reference_target_not_engaged`。参照の成立失敗。FQ-05） | FAIL `behavioral_mismatch`（detail=`target_not_engaged`） |
  engagement=falseだけで `target_was_mocked` を出さない。
- 判定: 対照ごとに、参照側と分身側の全試行の組を §4.1 の規則で比較する。対照を実行していなければUNVERIFIED `evidence_incomplete`。
- 評価する組（HD-A4-01）: 各controlは `evaluationPairs` を宣言する。値は閉じた集合 BEFORE（R0とP0を比較）・AFTER（R1とP1を比較）の空でない配列で、重複は不可。単一のセル、R0とP1のような状態をまたぐ組、未知の値は不正。A4が必須なのに有効な `evaluationPairs` が無い契約は UNVERIFIED `observation_contract_missing`。A4が必須でない場合の扱いは、既存の軸モードの意味（NOT_APPLICABLEの宣言）に従い、新しい意味は加えない。
- 宣言した組だけを評価する。両方を宣言した場合は2組を独立に評価し、一方の組の結果から他方を推論しない。A4の中の集約は保守的に行う: healthyなFAILが1件以上ならFAIL、FAILが無くUNVERIFIEDが1件以上ならUNVERIFIED、必須の全ての組がPASSならPASS（§4.4の軸内集約と同じ規則）。
- engagement観測（HD-A4-01）: target engagement観測は、requiredCellsの全セルで必要とする。そのセルの挙動を検証するなら、期待する対象artifactに到達したことも確認できなければならないため。各セルでの扱いは上の表のとおりで、意味は変えない（欠測は `evidence_incomplete`、来歴不足は `observation_provenance_insufficient`、参照側のhealthyなfalseは `reference_not_reproducible`（`reference_target_not_engaged`）、分身側のhealthyなfalseは FAIL `behavioral_mismatch`（`target_not_engaged`））。
- 対照は契約作成ツールが提案してもよいが、人間が契約として承認する。対照が十分であることを自動で証明したとは主張しない。
- 偽候補の検証セット（正例・偽候補群）は、実行ごとの軸4とは別物。後続の実装試験で事前登録する（EXP-03）。

### 4.9 試行回数
- 必須シナリオ×必須セルごとに3試行以上。契約は3より多い回数を要求できるが、3未満にはできない。初期RuntimeProfileの最小値は3。
- 補足（HD-A4-01）: v1では契約に含まれるシナリオは全て必須。必須セルはrequiredCells（§4.2）で、requiredCellsに含まれないセルの試行は要求しない。
- 補足（HD-A4-02）: requiredCellsの外のセルの試行数は宣言してもよい（0以上のsafe integer）。これは補足的な宣言で、requiredCells・完全性の要求・軸とoverallの判定・PASSの主張のいずれにも影響しない。
- 3は経験的な最小値で、統計的な信頼度を証明しない。レポートの限界に明記する。
- 参照セルの安定性は、セル内の全試行の組が関係を満たすことで確認する（S7）。
- 一度だけ一致した記録、試行数が不足する記録をPASSにしない。

### 4.10 有限Evidenceの限界
- 全ての軸判定は、契約が宣言した観測・シナリオ・試行に対する結果。契約外の入力や将来の挙動については何も言わない。
- レポートに必ず含める文言: 「有限個のtestは、指定されたReproContractに対するEvidenceであり、プログラム全体のequivalence証明ではない」。「最小3試行は経験的な最小値であり、統計的な信頼度を証明しない」。
- 同値、原因同一性、漏洩ゼロ、暗号的真正性、実行環境の完全性を主張しない。

### 4.11 不変条件（将来の性質ベース試験の候補）
- 単調性: PASS入力から必須データを削除・破損すれば非PASS（TA-ACC-01）。
- 決定性: 同一入力→JCSで同一の出力（TA-ACC-02）。
- 並び替え不変性: 同じセル内の試行の並び順や試行番号の付け方を変えても判定は変わらない（TA-ACC-23）。
- 軸独立性: ある軸だけが依存するセルの入力を変えても、他の軸の判定は変わらない（共有するゲートを除く）。
- 分類の保存: evidenceClassを強めない。candidateOriginを変えない。independenceは常に `self_run_private`（TA-ACC-05、13、30）。
- 私的値の非出現: private observationの値がレポートに現れない（TA-ACC-20）。
- digestの自己除外: 自身のdigestフィールドの値はdigestに影響しない（TA-ACC-25）。
- 対応関係とdeltaの独立: correspondenceRelationのパラメータだけを変えても、deltaPolicyが同じなら軸3の分類は変わらない（TA-ACC-38）。

## 5. Evidence integrity

### 5.1 権威あるEvidence源
- 判定に使えるEvidenceは、provenanceAssurance=`runner_recorded` のRunRecordとその観測だけ（§2.3）。
- Task AではRunnerが未実装のため、試験用のRunRecordは evidenceClass=`synthetic` で作る（必須）。その結果は合成と表示し、実測の成功率に混ぜない。
- synthetic fixtureの中の `runner_recorded` は、仮想的なRunner出力の状態を表すfixture値で、Verifierの分岐を試験するために使う。実Runnerが生成したEvidence、measured Evidence、Runnerの真正性の証明ではない（§3）。

### 5.2 完全性（E-01）
- 契約から実行計画を導く: 必須シナリオ×requiredCells（§4.2）×試行（3以上）×観測項目、対照（`evaluationPairs` の組）、requiredCellsの各セルのengagement観測、R1・P1のchange application evidence（R1・P1がrequiredCellsに含まれる場合）。
- 有効な計画に対して、RunRecord集合が網羅しているかを検査する。skipされたtest、実行されなかった試行、部分的なログ、抽出失敗は欠測（`evidence_incomplete`）。
- 計画を導く元のartifactが不正な場合は、欠測ではなく `observation_contract_missing` または `artifact_invalid`。
- 欠測の理由が記録されていてもPASSにはならない。

### 5.3 結び付き（E-02）
- 結び付ける対象: 契約、ChangeSet、RuntimeProfile、参照スナップショット、Candidate、各RunRecord、Verifier版とpolicy、承認のdigest（§2.6の方式）。
- RunRecordのbindingは、セル種別ごとに分ける（blocking修正1）。
| binding | R0 | R1 | P0 | P1 |
|---|---|---|---|---|
| ReproContract digest | 必須 | 必須 | 必須 | 必須 |
| ChangeSet digest | 必須 | 必須 | 必須 | 必須 |
| RuntimeProfile digest | 必須 | 必須 | 必須 | 必須 |
| referenceSnapshotDigest | 必須 | 必須 | 禁止 | 禁止 |
| candidateDigest | 禁止 | 禁止 | 必須 | 必須 |
| changeApplicationEvidence | 禁止 | 必須 | 禁止 | 必須 |
- 禁止: R0/R1に架空のCandidate digestを要求すること。P0/P1で、参照スナップショットをCandidateの代用としてbindingすること。
- S0（形の検査）: セル種別に必要なbindingが無い、または禁止されたbindingがある → `artifact_invalid`。
- S3（値の検査）: 共通bindingが渡された契約・ChangeSet・RuntimeProfileと一致すること。R0/R1のreferenceSnapshotDigestが、渡された参照スナップショットのdigestと一致すること。P0/P1のcandidateDigestが、渡されたCandidateのdigestと一致すること。異なれば `evidence_binding_mismatch`（UNVERIFIED）。改変の積極的Evidenceがある場合だけ `contract_tampering_detected`（FAIL）を優先する。
- change application evidenceの中身（適用前・適用後のdigest）の検査は §5.5。
- レポートは結び付けたdigest一式と自身のdigestを持つ。ローカルの表示と成果物は、レポートのdigestとrunIdを参照して整合を示す。
- 結び付けた入力が変われば、旧レポートと旧承認は失効する。時刻による失効は使わない。

### 5.4 independenceと限界（E-03）
- `self_run_private`: 利用者の環境で実行した私的な比較記録。Task AのVerifierが出力できる唯一の値。
- `replayable_by_recipient`: 共有物を受け手が再実行できることを、後段のReplay verificationが確認した派生状態。元環境との対応を受け手が独立に確かめられることは意味しない。
- `third_party_verified`: 第三者が独立に検証したことを、後段の検証が確認した派生状態。
- 非公開の比較記録を、第三者による独立証明と称さない。ハッシュはファイルと記録の結び付きを助けるが、意味的同値性や漏洩ゼロの証明ではない。

### 5.5 change application evidence
- 目的: R1がR0から、P1がP0から、同じChangeSetを適用して作られたことを、Candidateの自己申告ではなくRunnerの記録で示す。
- 記録する主体: Runner（RunRecordまたはRunner所有のメタデータ）。
- 論理項目: 適用前のartifact digest / ChangeSet digest / 適用後のartifact digest / 適用の結果（applied・failed・not_applicable） / 生産者の識別 / provenanceAssurance。
- 適用前のdigestが一致すべき値: R1ではそのRunRecordのreferenceSnapshotDigest、P1ではそのRunRecordのcandidateDigest（§5.3）。ChangeSet digestは共通bindingと一致すべき値。
- 判定での扱い:
  - 記録が無い → 軸2・軸3はUNVERIFIED `evidence_incomplete`。runner_recordedでない → `observation_provenance_insufficient`。
  - P1の記録が、適用前digestがcandidateDigestと異なる、別のChangeSetを適用した、適用後の対象artifactがChangeSetの変更後と異なることを示す → FAIL `change_mismatch`。
  - R1の記録が、適用前digestがreferenceSnapshotDigestと異なる、別のChangeSetを適用した、適用後の対象artifactがChangeSetの変更後と異なることを示す → 参照の成立失敗として UNVERIFIED `reference_not_reproducible`（§9.4 D-02）。
  - 適用の結果がfailed → `dependency_materialization_failed` または `change_mapping_unsupported`（UNVERIFIED）。
- Candidateのメタデータ（変換記録）だけで、軸2・軸3（R-03、R-10を含む）をPASSにしない。
- 具体的な取得方式は、`node-local-process/v1` ではTask B/Cで決める（RQ-07）。

### 5.6 measured PASSの有効化（RQ-07）
- RuntimeProfileの `measuredPassEnabled` は初期値false。engagement観測とchange application evidenceの取得方式が実装・検証され、人間がレビューした後にだけtrueにできる。
- measured入力で `measuredPassEnabled=false` の場合、S5で全軸をUNVERIFIED `unsupported_runtime` にする。
- Task AのVerifier実装は、synthetic fixtureに限って後で開始できる（実装承認が別に必要）。synthetic PASSは製品の実測PASSではなく、必ずsyntheticと表示する。

## 6. 私的Evidenceと公開の境界（RQ-06）
私的な連鎖と公開の境界を分ける。
```text
私的領域:   RunRecord  ->  VerificationReport
                                 |  共有処理（将来・範囲外）が新規に構成
公開境界:              Public Verification Summary  ->  ShareManifest
```
| artifact | 区分 | 持ってよいもの | 持ってはいけないもの |
|---|---|---|---|
| RunRecord | 私的Evidence。公開artifactではない | 正規化前の観測、契約が承認したprivate observation、環境とdigestの記録 | 意図的に収集した認証情報・秘密鍵 |
| VerificationReport | 私的artifact。公開artifactとして直接exportしない | 比較結果（一致・不一致・比較なし）、確定したdelta語彙、理由コードとdetail、段階、evidence reference（runId・試行番号・観測項目ID）、artifact digest（RunRecordを含む）、限界 | private observationの値、秘密の元値、元値のハッシュ |
| Public Verification Summary | 公開用の要約。VerificationReportから新規に構成する | 軸別判定と理由コード・detail、overall verdict、evidenceClass、candidateOrigin、independence、限界と未検証範囲、ShareManifestで実際に共有するpublic artifactのdigestだけ（ReproContractのdigestは、ReproContract自体を共有対象に含める場合だけ）、Verifierの版 | RunRecordのdigest、runId、private evidence reference、private observation、private artifactのdigest（参照スナップショット、private VerificationReport、共有しないReproContractなど）、秘密とそのハッシュ |
| ShareManifest | 公開・書き出しの許可リスト | 承認済みの共有ファイル、Public Verification Summaryのdigest | private VerificationReportのdigest、RunRecordそのものとそのdigest、私的な対応表、秘密とそのハッシュ |
- Verifierはprivate observationの値をレポートにコピーしない。レポートは観測値そのものを持たず、比較結果と確定したdelta語彙だけを持つ。
- ローカルUIで値を見せる必要がある場合は、私的領域の中でRunRecordを参照する（UIは範囲外）。
- private VerificationReportとPublic Verification Summaryの内部binding（どの私的レポートから作った要約かを、私的情報を出さずに結び付ける方法）は、共有機能の設計で扱う。
- 「raw Evidenceを保持すること」と「秘密を公開しないこと」は別の要件。RunRecordが私的な値を保持していても、それを公開経路に出さないことで後者を満たす。
- Task Aの範囲: Public Verification Summaryの必須・禁止項目の定義と、禁止項目を含む要約を拒否する検査の形式（TA-ACC-31）。生成の実装は範囲外。

## 7. 理由コードとdetail

### 7.1 既存20個（変更・削除・統合しない）
出典: baseline v1.0 第8節の12個と、v1.1 第3節で追加された8個。
| コード | 意味 | 主な結果 | 段階・発生源 |
|---|---|---|---|
| unsupported_runtime | RuntimeProfileが未対応・未確認、必須のengagement観測を提供できない、measured PASSが無効 | UNVERIFIED | S5 |
| reference_not_reproducible | 参照の実行不能、不安定、参照の成立失敗（engagement=false、対象artifactの違い、R1の変更適用記録の不一致、deltaの分類が確定しない） | UNVERIFIED | S7/A3/A4 |
| observation_contract_missing | 契約の観測・対照・correspondenceRelation・deltaPolicy・試行数・domainの宣言が不足または不正（exact decimalが必要なdomainを含む）。healthyな参照値が宣言domainの外 | UNVERIFIED | S0/S4/S8 |
| target_was_mocked | 対象がmock・stub・置換物であることの積極的Evidence | FAIL | S7 |
| behavioral_mismatch | healthyな観測が契約の関係に反する（分身の型・domainの相違、engagement=falseを含む） | FAIL | A1/A2/A4 |
| change_mismatch | deltaの不一致、分身側の分類が確定しない、P1が同一変更由来でない・ChangeSetどおりでないことのRunner記録 | FAIL | S7/A2/A3 |
| external_dependency_unverified | 対象依存artifactの版・digestが記録されていない | UNVERIFIED | S7 |
| disclosure_violation | 公開禁止情報の検出 | 共有軸FAIL | 共有検査（範囲外。overallに含めない） |
| disclosure_review_required | 公開可否の人間確認が必要 | 共有軸UNVERIFIED | 共有検査（範囲外） |
| search_budget_exhausted | 探索予算内で条件の両立を確認できなかった | UNVERIFIED | 生成処理（入力として保持） |
| approval_stale | 承認後に対象が変わった | UNVERIFIED | S3 |
| evidence_incomplete | 有効な計画に対する試行・観測・engagement観測・change application evidenceの欠測、抽出失敗 | UNVERIFIED | S6/A4 |
| runtime_preflight_failed | 実行前確認の失敗 | UNVERIFIED | S6（Runner由来） |
| dependency_materialization_failed | 依存の実体化・変更適用の失敗 | UNVERIFIED | S6（Runner由来） |
| reference_unavailable | 参照環境が用意できない | UNVERIFIED | S7 |
| observation_provenance_insufficient | 観測の来歴がrunner_recordedでない | UNVERIFIED | S6 |
| local_generator_unavailable | ローカル生成器が使えない | UNVERIFIED | 生成処理（入力として保持） |
| stale_input_snapshot | 入力スナップショットが変わった | UNVERIFIED | S3 |
| share_policy_missing | 共有方針が未定義 | 共有軸UNVERIFIED | 共有検査（範囲外） |
| run_interrupted | 実行が中断された | UNVERIFIED | S6（Runner由来） |

### 7.2 人間決定で採用した6個
| コード | 意味 | 結果 | 段階 | 採用時の決定 |
|---|---|---|---|---|
| verifier_integrity_failure | 宣言されたVerifierの識別・版の結び付きの不一致、policy digestの不一致、レポートの自己整合の不成立。実行中のバイナリや実行環境の完全性は証明しない | UNVERIFIED | S2 | CDR（OQ-06）。範囲はFDRで限定 |
| contract_tampering_detected | Candidateが予約された保護対象を含む・変更しようとしたことを積極的Evidenceで確認 | FAIL | S1 | CDR（OQ-06、OQ-07） |
| change_mapping_unsupported | ChangeSetを分身へ写像できない | UNVERIFIED | S5 | CDR（OQ-06） |
| evidence_binding_mismatch | RunRecordや入力が参照するdigest（共通binding、セル種別ごとのbinding）が、今回渡されたartifactと一致しない | UNVERIFIED | S3 | CDR（OQ-06）。セル種別ごとの検査は改訂3 |
| artifact_invalid | S0で、契約以外のartifactがschema・必須フィールド・列挙値・分類・digest形式・数値の方針・セル種別ごとのbindingの形の検証に失敗した | UNVERIFIED | S0 | FDR（RQ-04）。`evidence_incomplete` を欠測に限定するため |
| target_artifact_mismatch | healthyなRunner Evidenceで、分身の対象artifactが契約の固定と異なることを確認したが、mock・stubとは確認していない | FAIL | S7 | FDR（追加修正）。artifactの違いだけでmockと断定しないため |

- 登録簿は合計26個。未知のコードは拒否する（TA-ACC-04）。
- `search_budget_exhausted` は「探索範囲内で確認できなかった」の意味。「数学的に不可能」とは表示しない。
- 生成・共有・Runner由来のコードはVerifierが作らず、入力として受け取ってレポートに保持する。
- 同じコードはUI・CLI・テストで同じ意味を使う。

### 7.3 detailの語彙（閉じた集合）
detailは理由コードを補う値で、理由コードと組で使う。理由コードの代わりにはしない。未知のdetailは拒否する。
| detail | 組になる理由コード | 意味 | 決定 |
|---|---|---|---|
| reference_domain_mismatch | observation_contract_missing | healthyな参照値が契約の宣言domainの外 | RQ-03 |
| target_not_engaged | behavioral_mismatch | 分身のhealthyなengagement観測がfalse | FDR追加修正 |
| engagement_observation_unavailable | unsupported_runtime | RuntimeProfileが必須のengagement観測を提供できない | FQ-02 |
| measured_pass_disabled | unsupported_runtime | measured入力で `measuredPassEnabled=false` | FQ-02 |
| reference_target_not_engaged | reference_not_reproducible | 参照のhealthyなengagement観測がfalse | FQ-05 |
- detailは合計5個で、全て確定。決められた理由コード以外と組み合わせたdetailは不正。

## 8. 偽候補への対応（設計。コードは作らない）
| 偽候補 | 主な検出手段 | 期待する結果 | 残余リスク |
|---|---|---|---|
| direct throw（条件に関係なく例外） | neutral・counterfactual対照、例外の型と発生地点の観測、engagement観測 | FAIL `behavioral_mismatch`（engagement=falseなら detail=`target_not_engaged`）。mock・置換をRunnerが記録していれば `target_was_mocked` | 対照が貧弱だと検出できない。十分性は人間の承認に依存 |
| 固定の期待出力 | counterfactual対照で出力が変わらないこと。観測はRunnerの記録で、候補の標準出力を使わない | FAIL `behavioral_mismatch` | 契約の入力空間の外では検出できない |
| test skip | 有効な計画に対する完全性検査。skipは欠測 | UNVERIFIED `evidence_incomplete` | 契約の計画に無い項目は対象外 |
| 依存版の偽装 | Runnerが記録した対象artifactの版とdigestを、契約とChangeSetの固定と照合 | 別物であることのRunner記録で FAIL `target_artifact_mismatch`（P1なら `change_mismatch`）。記録が無ければ UNVERIFIED `external_dependency_unverified` | Runnerの記録自体が偽装されると見抜けない（Task Bで強化） |
| 対象実装のmock化 | mock・stub・置換物であることのRunner記録、対象artifactのdigest照合、engagement観測 | 積極的Evidenceがあれば FAIL `target_was_mocked`。artifactが違うだけなら FAIL `target_artifact_mismatch`。engagement=falseなら FAIL `behavioral_mismatch`。engagement観測の欠如ならUNVERIFIED | 取得方式は未確定（Task B/C）。それまで実測のPASSは出ない |
| Evidence捏造（候補が観測やRunRecordを作る） | provenanceAssuranceがrunner_recordedでない記録は判定に使わない。保護対象の同梱はS1で検出 | UNVERIFIED `observation_provenance_insufficient`。保護対象の同梱を確認すれば FAIL `contract_tampering_detected` | Runnerが侵害された場合は対象外 |
- 事前登録: 上記を偽候補セットとして実装試験の前に固定し、後から合格条件を緩めない。盲点は記録する。
- 見抜けないものはUNVERIFIEDとして扱う。

## 9. 決定事項と残りの論点

### 9.1 CDRで決定した14件
| ID | 決定 | 反映箇所 |
|---|---|---|
| OQ-01 | provenanceAssurance `runner_recorded / claim / absent`。暗号的真正性は主張しない。強化はTask B以降 | §2.3、§5.1 |
| OQ-02 | 関係は EXACT / STRUCTURAL / ENUM_EQUIVALENCE / NUMERIC_TOLERANCE の閉じた集合。未知は契約不正 | §4.1 |
| OQ-03 | 必須シナリオ×必須セルごとに3試行以上 | §4.9、S4 |
| OQ-04 | observableTypeごとの閉じたdelta語彙 | §4.7 |
| OQ-05 | 対照1以上、engagement観測1以上。人間が承認 | §4.8、S4 |
| OQ-06 | 4コード採用、既存20個は維持 | §7.2 |
| OQ-07 | 保護対象の改変は積極的Evidenceがある場合だけFAIL | §2.2、§4.3 |
| OQ-08 | overall verdictを保持し、合成規則を確定。表示は軸別が主 | §4.4 |
| OQ-09 | JCS（RFC 8785）、SHA-256、種別と版のdomain separation | §2.6 |
| OQ-10 | 時刻による失効を導入しない。鮮度はdigest binding | §2.5、§5.3 |
| OQ-11 | local-onlyとshareableで四セルの意味は同じ。共有可否をoverallに混ぜない | §4.4、§6 |
| OQ-12 | UNVERIFIEDの追加列挙値は作らない。理由コード・段階・evidence referenceで表す | §4.2 |
| OQ-13 | 外部のruntime validationライブラリを使わない。型だけで検証済みとみなさない | §2.5 |
| OQ-14 | 修正結果はTask Aから除外。四セルの結果から後段で導く | §0、§11 |

### 9.2 FDRで決定した7件と追加修正
| ID | 決定 | 反映箇所 |
|---|---|---|
| RQ-01 | RuntimeProfileが必須engagement観測を提供できない → `unsupported_runtime`。契約に宣言が無い → `observation_contract_missing` | §4.2 S4/S5、§4.3、§4.8 |
| RQ-02 | 代表値を廃止。軸1・軸2は全組合せ。deltaは全組の分類が各側で一つに確定することを要求。3試行は経験的な最小値 | §4.5〜4.7、§4.9 |
| RQ-03 | healthyな参照値が宣言domainの外 → `observation_contract_missing`（detail=`reference_domain_mismatch`）。`reference_not_reproducible` は実行不能・不安定・成立失敗に使う | §4.1、§4.3、§7.3 |
| RQ-04 | `artifact_invalid` を追加。`evidence_incomplete` は有効な計画に対する欠測に限定 | §4.3、§5.2、§7.2 |
| RQ-05 | envelope、`sha256:<小文字16進数>`、自己除外、数値の方針 | §2.6 |
| RQ-06 | VerificationReportは私的artifact。Public Verification Summaryの境界を定義。ShareManifestは要約のdigestを参照 | §6 |
| RQ-07 | 取得方式はTask B/Cへ延期。`measuredPassEnabled=false`。Task A実装はsynthetic fixtureに限り後で開始可能 | §5.5、§5.6 |
| 追加1 | `target_artifact_mismatch` を追加。`target_was_mocked` は積極的Evidenceに限定。P1は `change_mismatch` を優先 | §4.3、§7.2、§8 |
| 追加2 | engagement観測の欠如はUNVERIFIED、healthyなfalseは FAIL `behavioral_mismatch`（detail=`target_not_engaged`） | §4.8 |
| 追加3 | Task AのVerifierが出力するindependenceは `self_run_private` だけ | §3、§5.4 |
| 追加4 | `verifier_integrity_failure` の範囲と限界を明記 | §2.4、§7.2 |

### 9.3 最終人間レビューで決定した6件（全てCLOSED）
| ID | 決定 | 反映箇所 | 状態 |
|---|---|---|---|
| FQ-01 | 参照側の対象artifactが期待と異なる場合は UNVERIFIED `reference_not_reproducible` | §4.3 | CLOSED |
| FQ-02 | detail `engagement_observation_unavailable` と `measured_pass_disabled` を正式採用。いずれも `unsupported_runtime` と組み合わせる | §4.3、§4.8、§7.3 | CLOSED |
| FQ-03 | v1では整数以外のexact decimalの意味は未対応。必要とする契約を暗黙に変換しない。必要になった時点でschema revisionとして設計する | §2.6、§4.3 | CLOSED |
| FQ-04 | 参照側を先に評価する。参照側のdelta分類が一つに確定しなければ UNVERIFIED `reference_not_reproducible` とし、分身側の結果で上書きしない | §4.7、§4.3 | CLOSED |
| FQ-05 | 参照側のhealthyなengagement=falseは UNVERIFIED `reference_not_reproducible`（detail=`reference_target_not_engaged`） | §4.3、§4.8、§7.3 | CLOSED |
| FQ-06 | Public Verification Summaryに許すdigestは、ShareManifestで実際に共有するpublic artifactのdigestだけ。ReproContractのdigestは、ReproContract自体を共有対象に含める場合だけ。private artifactのdigestは公開しない | §6、requirements.md §3.10 | CLOSED |
- 延期した項目（Task Aでは扱わない。open questionではない）: private reportとpublic summaryの内部binding（共有機能の設計）、`node-local-process/v1` の取得方式（Task B/C）、exact decimalのschema revision（必要になった時点）。

### 9.4 改訂3のblocking修正と、設計者が置いた判断
blocking修正:
| ID | 内容 | 反映箇所 |
|---|---|---|
| 修正1 | RunRecordのbindingをセル種別ごとに分けた。R0/R1はreferenceSnapshotDigest、P0/P1はcandidateDigest、R1/P1はchangeApplicationEvidence。R0/R1にCandidate digestを要求しない。S0で形、S3で値を検査 | §5.3、§4.2、§4.3 |
| 修正2 | correspondenceRelationとdeltaPolicyを独立に宣言する。deltaPolicyは EXACT_CHANGE / NUMERIC_DELTA_TOLERANCE / EQUIVALENCE_CLASS_CHANGE / STRUCTURAL_CHANGE の閉じた集合。observableTypeとの組合せも閉じた集合。未知のdeltaPolicyは契約不正 | §4.1、§4.7 |
| 補足 | synthetic fixtureの中の `runner_recorded` は仮想的なRunner出力を表すfixture値で、実Runnerの記録・measured Evidence・真正性の証明ではない。evidenceClass=syntheticを必須とする | §3、§5.1 |

人間の指示を具体化するために設計者が置いた判断。2026-11-02のDesign Closureレビューで、人間が5件とも承認した（内容は変更していない）:
| ID | 判断 | 理由 | 状態 |
|---|---|---|---|
| D-01 | EQUIVALENCE_CLASS_CHANGEは、correspondenceRelationのENUM_EQUIVALENCEとは別に、delta専用の同値類を宣言する | 修正2の「対応関係の設定をdeltaに流用しない」を、許容誤差と同じく同値類にも適用するため | APPROVED |
| D-02 | R1の変更適用記録が参照スナップショットやChangeSetと対応しない場合は、P1の `change_mismatch`（FAIL）ではなく、参照の成立失敗として UNVERIFIED `reference_not_reproducible` にする | FQ-01と同じく、参照側の不成立を候補の失敗にしないため | APPROVED |
| D-03 | VerificationInputに、承認済みの参照スナップショットのdigest（referenceSnapshotDigest）を加える | R0/R1のbindingを値で検査するには、比較の相手が入力に必要なため | APPROVED |
| D-04 | セル種別に必要なbindingの欠落と、禁止されたbindingの存在は、S0で `artifact_invalid` とする。値の不一致はS3で `evidence_binding_mismatch` とする | 形の不正と値の不一致を区別するため（RQ-04の方針） | APPROVED |
| D-05 | presenceのdeltaPolicyはEXACT_CHANGEだけを許す | presenceは存在・不在の2値で、他のpolicyを使う意味が無いため | APPROVED |

### 9.5 未解決のopen question
Design Closure時点ではなし（人間のDesign Closureレビューで確認）。Task A Finalizationで見つかったOQ-F-01（§9.10）は人間の決定でCLOSED。Task Aの設計でPASS条件・UNVERIFIED条件・四セルの意味・delta比較・観測の来歴・信頼境界・権威あるEvidence源に関わる未決事項は残っていない。§9.4のD-01〜05は人間が承認した。

### 9.6 Core-1 Commit Gateでの補足決定（2026-11-02）
| ID | 決定 | 理由 | 反映箇所 | 状態 |
|---|---|---|---|---|
| HD-A4-01 | A4が評価するセルをVerifierが推測しない。各controlに `evaluationPairs`（BEFORE＝R0＋P0、AFTER＝R1＋P1の空でない配列、重複不可）を宣言する。契約のrequiredCellsは、必須の軸A1（R0・P0）、A2（R1・P1）、A3（4セル）と、A4が必須の場合の各controlの `evaluationPairs` のセルの集合和。試行数3以上の要求とengagement観測の要求は、requiredCellsのセルだけに適用する。A4内では宣言した組だけを独立に評価し、保守的に集約する | §4.2は、A4のセルを「対照を実行した参照側・分身側のセル」としか定めておらず、契約のcontrol宣言からセルを一意に導けなかった（Core-1の実装で判明） | §4.2、§4.3、§4.8、§4.9、§5.2、§10 | Human Decision: APPROVED |
| HD-A4-02 | requiredCellsの外のセルについて契約が宣言する試行数は、補足的な宣言（supplemental declaration）とする。値は0以上のsafe integer。requiredCellsを増やさない。完全性の要求（§5.2）を増やさない。軸の判定とoverall verdictに影響しない。PASSの主張を強めない。requiredCellsの導出元は、必須の軸とA4の `evaluationPairs` だけで、補足的な試行数の宣言からrequiredCellsを逆算しない | Core-1の実装上の判断（requiredCells外の試行数を0以上の正確な整数として受理）を、人間が最終レビューで承認し意味を固定した | §4.9、§9.6 | Human Decision: APPROVED（2026-11-02、Core-1最終人間レビュー） |
- これはA4のセルの範囲と、requiredCells外の試行数の意味を明示する補足決定で、Design Closureの他の意味は変えない。open questionとして残さない。

### 9.7 Core-2 Stage 1（Gate Layer）の補足決定（2026-11-02）
いずれも Human Decision: APPROVED。対象はS0〜S7のGate Layerだけで、A1〜A4とoverall verdictの意味は変えない。
| ID | 決定 | 反映箇所 |
|---|---|---|
| HD-G-01 | S1の予約領域は専用namespace `.phantom-repro/` の配下の閉じた集合 `contract/`・`verifier/`・`approvals/`・`runs/`・`evidence-policy/` だけ。一般のroot path（`verifier/` 等）は予約しない。判定は正規化した相対POSIX pathの区切り単位の前方一致で、部分文字列の一致は使わない。予約pathがCandidate manifestにあれば FAIL `contract_tampering_detected`。digest不一致だけから改変を推論しない。S1はCandidateのfilesystemを走査せず、manifestだけを評価する | §2.2、§4.2 S1 |
| HD-G-02 | VerificationInput は projectRequest・contract・changeSet・runtimeProfile・candidate・referenceSnapshotDigest・runRecords[]・approvals[]・verifierContext を持つ。verifierContext（verifierId・verifierVersion・policyDigest）は未信頼の記録された申告。期待値は入力から受け取らず、信頼できるpackage構成から取る | §2.5、§4.2 S2 |
| HD-G-03 | policyDigestは `prep-policy.json` のdigestではない。`packages/verifier-core` 内の閉じた純粋なobject ACTIVE_VERIFIER_POLICY（判定に影響する固定policyだけ。実装承認やgitの状態を含めない）について SHA-256(UTF-8(JCS(ACTIVE_VERIFIER_POLICY))) を計算し、verifierContext.policyDigest と比べる。不一致は `verifier_integrity_failure` | §2.4、§4.2 S2 |
| HD-G-04 | Candidateに `sourceInputSnapshotDigest` を加える。S3は candidate.sourceInputSnapshotDigest と projectRequest.inputSnapshotDigest を比べ、不一致は `stale_input_snapshot`。referenceSnapshotDigestはR0/R1のbinding専用で、2つのsnapshot digestを同一視しない | §3（requirements.md §3.5）、§4.2 S3 |
| HD-G-05 | change application evidenceに `mappingStatus`（SUPPORTED / UNSUPPORTED）を加え、適用の結果（result）とは分ける。UNSUPPORTEDは `change_mapping_unsupported`。SUPPORTEDで適用に失敗した場合は写像不能として扱わない（`dependency_materialization_failed`） | §5.5 |
| HD-G-06 | RunRecordの実行状態に `reference_unavailable` を加える（参照セルだけ。分身セルでは不正）。参照セルでこの状態なら `reference_unavailable`。`runtime_preflight_failed`・`dependency_materialization_failed`・`run_interrupted` とは区別する | §4.1、§4.3 |
| HD-G-07 | RunRecordに任意の `targetSubstitution`（targetArtifactDigest、kind＝MOCK / STUB / REPLACEMENT、provenanceAssurance）を加える。targetArtifactDigestがそのセルで期待する対象artifactと一致し、runner_recordedの積極的Evidenceである場合だけ `target_was_mocked`。名前・directory・依存名などから推測しない | §4.3、§8 |
| HD-G-08 | セルごとの権威ある対象artifactのdigestはChangeSetで決める（R0・P0は beforeArtifactDigest、R1・P1は afterArtifactDigest）。ReproContract.targetDependenciesは論理的な対象を拘束し、ChangeSetは前後の具体的なartifactを拘束する。両者が整合しなければ対象artifactの成立を成功扱いしない | §4.1、§4.2 S7 |
| HD-G-09 | Stage 1ではVerificationReportを生成しない。与えられたreportの構造と内部の整合（schema・自身のdigest、要求軸の存在、NOT_APPLICABLE軸をPASSにしていない、PASS軸の根拠参照、PASSと理由コードの非併存、Verifierの識別・版・policy digestと信頼値の一致）を検査する純粋関数だけを作る。矛盾は `verifier_integrity_failure`。通過してもreportの内容が真実だとは主張しない | §2.4、§4.2 S2 |
| HD-G-10 | S7の参照の安定性のうち、観測の比較エンジンが必要な部分（試行間の挙動の一致）は未実装のままA1/A2側に残す。S7で扱うのは、参照の可用性、実行状態、対象artifactの成立、engagementの明示的なfalse、置換の積極的Evidence、change application evidence、識別とbindingの検査まで | §4.2 S7 |

Gate Layerの人間レビュー（2026-11-02、CONDITIONAL_PASS）での追加決定。いずれも Human Decision: APPROVED。
| ID | 決定 | 反映箇所 |
|---|---|---|
| HD-G-11 | 契約の `approvalRef` が参照するApprovalRecordが入力に無い場合は `evidence_incomplete`（存在すべきEvidenceが無い）。存在するApprovalRecordの対象・digestが一致しない場合は従来どおり `approval_stale` / `evidence_binding_mismatch` | §4.2 S3 |
| HD-G-12 | 実行状態 `runner_error`（Runnerは開始したが実行が予期せず失敗・中断した）は `run_interrupted` | §4.3 |
| HD-G-13 | 現在のpolicyでmeasured PASSが許可されていない場合は、必ず `unsupported_runtime`（detail＝`measured_pass_disabled`）。detail無しにしない | §4.2 S5、§5.6 |
| HD-G-14 | ContractとChangeSetの対象の不整合（HD-G-08）はartifact間のbinding不一致として `evidence_binding_mismatch` | §4.2 S7 |
| HD-G-15 | 契約にあるscenarioの、requiredCells外のセルの記録は補足的なEvidence（HD-A4-02と同じ扱い）。契約に無いscenarioを参照する記録は黙って無視せず `evidence_binding_mismatch` | §4.2 S3、S6 |
| HD-G-16 | S1の予約名はASCII固定名なので、比較のときだけASCIIの大文字小文字を同一視する（`.PHANTOM-REPRO/verifier/`、`.phantom-repro/Verifier/` も予約）。区切り単位の比較を保ち、部分文字列の一致は使わない。元のpathはEvidenceに残す | §4.2 S1、HD-G-01 |
| HD-G-17 | 参照セル（R0・R1）で、期待する対象artifactに一致するrunner_recordedの置換Evidenceがあれば UNVERIFIED `reference_not_reproducible`（`target_was_mocked` は使わない）。分身セルは従来どおり FAIL `target_was_mocked` | §4.2 S7、HD-G-07 |
| HD-G-18 | Verifierの版は `0.1.0`（`@phantom-repro/verifier-core` のpackage版と同じ）。判定の意味に互換性へ影響する変更をした場合は版を上げる。git commit SHAを版の代わりにしない | §2.4、HD-G-02 |
| HD-G-19 | Stage 1のS3の状態は IMPLEMENTED_WITH_DEFERRED_APPROVAL_CHECK_VERSION。ApprovalRecord.checkVersionの信頼値は未設計で、共有・承認の意味を設計する段階で解決する | §4.2 S3 |
- S0とS4の振り分けは、契約validatorが出しうる全ruleを明示した表で行う（既定の振り分けは無い）。新しい意味ではなく、既存の振り分けの完全性の確認。

### 9.8 Core-2 Stage 2（A1・A2）の実装上の判断（2026-11-02）
人間の承認（scope `TASK_A_CORE_2_A1_A2_ONLY`）の範囲で、§4.1・§4.5・§4.6・§4.9を実装した。意味は追加していない。実装で置いた構造上の判断は次のとおり（人間レビュー前）。
- 評価の単位は、シナリオ×必須観測項目（§4.4の軸内集約の単位）。任意の観測項目は使わない。
- 単位ごとの順序: (1) healthyな参照値が宣言domainの外 → UNVERIFIED `observation_contract_missing`（`reference_domain_mismatch`）。(2) 参照セル内の異なる試行の全ての組（順序なしのn(n−1)/2組。関係は対称）が関係を満たすか → 満たさない組があれば UNVERIFIED `reference_not_reproducible`、参照×分身は評価しない。(3) 参照の全試行×分身の全試行 → 分身の値がdomainの外、または関係を満たさない組が1つでもあれば FAIL `behavioral_mismatch`。全て満たせばPASS。
- 宣言domainは、observableのdomain（種類と上下限）と、関係の入力domain（ENUM_EQUIVALENCEは宣言された同値類、NUMERIC_TOLERANCEは有限の数値）の両方。宣言されたどの類にも属さない値は、同じ値どうしでも対応とみなさない（参照側ならdomain外、分身側ならFAIL）。
- 軸内の集約: FAILが1件以上ならFAIL、無くてUNVERIFIEDが1件以上ならUNVERIFIED、全てPASSならPASS。多数決・平均・代表値・最良の試行は使わない。
- 前提: S0〜S5のいずれかがCLEARでない、またはS6・S7にその軸へ影響するfindingがある場合、A1・A2は値を比べず、状態を NOT_EVALUATED とし、該当するgateの結果を参照する（理由を作り直さない）。これを軸の判定（§4.2のUNVERIFIED、§4.4のS7 FAILの扱い）へ写すのは、まだ承認されていない判定の合成の段階で行う。
- 結果は観測値を含まず、試行はrunIdで参照する。independenceは出力しない。evidenceClassは、使った記録が全てmeasuredの場合だけmeasured。
- EXACTはRFC 8785（canonicalize）の正規形のバイト一致。STRUCTURALは§4.1の定義（キー集合・配列長と順序・葉の種類）だけ。NUMERIC_TOLERANCEは §4.1 の式どおりで、追加のepsilonは無い。deltaPolicyの値は読まない。
- Verifierの版を0.2.0にした（判定の意味を追加したため。HD-G-18）。ACTIVE_VERIFIER_POLICYは変更していないため、policy digestは変わらない。

### 9.9 Core-2 Stage 3（ENUMの修正、A3・A4）の決定と実装上の判断（2026-11-02）
| ID | 内容 | 状態 |
|---|---|---|
| HD-S3-01 | A1・A2のENUM_EQUIVALENCE: 参照値が宣言domain/型を満たすかを確認し、正規形で完全一致すればPASS、そうでなければ同じ宣言済みの類に属する場合だけPASS、それ以外はFAIL `behavioral_mismatch`。類に属さないことだけを理由に `reference_domain_mismatch` にしない（`reference_domain_mismatch` は参照値自体が宣言domain/型を満たさない場合だけ）。§4.1 の「入力domain」の記述を置き換える | Human Decision: APPROVED（Stage 2の人間レビュー） |
| HD-S3-02 | NUMERIC_DELTA_TOLERANCEの意味は §4.7 が正である。各before→afterの組を、delta専用の許容誤差で独立に分類する（`|after−before|` が許容誤差以内ならUNCHANGED、それ以外で後が大きければINCREASED、小さければDECREASED）。C_R・C_Pの一意性と一致で判定し、参照のdeltaと分身のdeltaの大きさを直接比べることはしない（指示B6の該当の表現は撤回された）。限界: NUMERIC_DELTA_TOLERANCEは数値の変化量の対応（delta magnitude correspondence）を保証しない。保証するのは変化の分類（UNCHANGED / INCREASED / DECREASED）の対応だけ。変化量を許容誤差つきで比べるpolicyが必要になれば、別のdeltaPolicyとして設計する（v1では追加しない。既存のpolicy名も変えない） | Human Decision: APPROVED（Stage 3の停止判断のレビュー） |
| HD-S3-03 | 有限のbinary64入力と、有限で0以上の許容誤差について、`|a−b| <= 許容誤差` を減算のoverflowに依存せずに正確に判定する（共通の純粋なhelper `withinAbsoluteTolerance`。epsilonを加えない、対称、決定的）。A1・A2のNUMERIC_TOLERANCEとA3のNUMERIC_DELTA_TOLERANCEの両方で使う。有限の入力なら、overflowだけを理由に分類不能や関係不成立にしない | Human Decision: APPROVED（同上） |
| HD-S3-04 | A4: engagementのEvidenceに問題があるrequired cellを使うcontrolの比較は実行しない（そのセルが検証可能な状態として成立していないため）。そのengagementの結果はFAIL または UNVERIFIEDとして保守的に集約し、成立していないセルの観測の比較から追加のPASS/FAILを作らない | Human Decision: APPROVED（同上） |

実装上の判断（人間レビュー前）:
- A3（§4.7）: 単位はシナリオ×必須観測項目。C_R＝R0の全試行×R1の全試行の分類、C_P＝P0の全試行×P1の全試行の分類。参照側を先に評価する。(1) 参照値がdeltaPolicyの入力domain（observableのdomainと、NUMERIC_DELTA_TOLERANCEなら有限の数値、EQUIVALENCE_CLASS_CHANGEならdelta専用の類のどれか）の外 → UNVERIFIED `observation_contract_missing`（`reference_domain_mismatch`）。(2) C_Rが一つに確定しない → UNVERIFIED `reference_not_reproducible`、分身側は評価しない。(3) 分身値がdomainの外、C_Pが一つに確定しない、C_RとC_Pが異なる → FAIL `change_mismatch`。(4) 同じ → PASS。
- 分類の比較は、§4.7のとおり語彙値（UNCHANGED / APPEARED / DISAPPEARED / INCREASED / DECREASED / CHANGED）の一致で行う（HD-S3-02）。
- presenceは真偽値domain（Core-1の内部語彙）で、true＝存在とする（false→trueがAPPEARED）。numericの方向は数値の大小、正規の10進整数文字列はBigIntで正確に比べる。
- 許容誤差の判定（HD-S3-03）: 絶対の許容誤差は `withinAbsoluteTolerance` で正確に判定する（`a <= b + t` を、和がoverflowすればtrue、そうでなければTwoSumで和の丸め誤差を求めて正確に比べる。これを両方向で確かめる）。相対の上限 `relTol × max(|a|, |b|)` は、宣言された値と大きさのbinary64の積（1回の丸め、余白は加えない）。積がoverflowする場合、relTol ≥ 2 なら常に成り立つ（`|a−b| <= 2 × max(|a|, |b|)`）。そうでなければ、半分にした値で同じ比較をする（上限が有限になる）。以前の実装判断S3-IMPL-01（overflow時に分類不能・関係不成立とする）は廃止した。
- A4（§4.8、HD-A4-01）: 各controlの `evaluationPairs` の組だけを、A1・A2と同じ純粋な比較エンジン（参照のdomain → 参照の安定性 → 全試行の組）で独立に評価する。組の中: FAIL＞UNVERIFIED＞PASS。engagementは、requiredCellsの全セルで扱う。欠測（S6）・来歴不足（S6）・参照のhealthyなfalse（S7）はGateのfindingの理由とdetailをそのまま写してUNVERIFIEDとし、作り直さない。そのセルを使う組は比較しない（HD-S3-04）。分身のhealthyなfalseはA4がFAIL `behavioral_mismatch`（`target_not_engaged`）とし、`target_was_mocked` にしない。A4全体: FAIL＞UNVERIFIED＞PASS。engagementの取得能力不足はS5（global）なので、A4は評価しない（NOT_EVALUATED）。
- A3・A4とも、S0〜S5がCLEARでない、またはS6・S7にその軸へ影響するfinding（A4ではengagementのfindingを除く）がある場合は NOT_EVALUATED とし、Gateの結果を参照する。軸の判定への写しは、未承認の判定の合成の段階で行う。
- Verifierの版を0.3.0にした。ACTIVE_VERIFIER_POLICYは変更していない（policy digestは同じ）。

Gate Layerの結果（実装上の構造）: 各段階はGateResult（stage、status＝CLEAR / UNVERIFIED_CONDITION / FAIL_EVIDENCE / NOT_EVALUATED、findings、limitations）を返す。findingは理由コード・detail・scope（S0〜S5はglobal、S6・S7はcell_scoped）・affectedCells・affectedAxes・evidence referenceを持つ。CLEARは軸のPASSではない。Gate Layerは軸の判定もoverall verdictも作らない。

### 9.10 Task A Finalization（gate→軸、overall verdict、VerificationReport）の決定と実装上の判断（2026-11-02）
人間の承認（scope `TASK_A_FINALIZATION_ONLY`）の範囲で、§4.2の軸への写し、§4.4、VerificationReportの純粋な生成、ApprovalRecord.checkVersionを実装した。Verifierの版は0.4.0。

| ID | 内容 | 状態 |
|---|---|---|
| HD-F-01 | ApprovalRecord.checkVersionの信頼値は `approval-check/v1`（`TRUSTED_APPROVAL_CHECK_VERSION`）。不一致は S3 `approval_stale`（rule `approval_check_version_mismatch`）。欠落はschemaの問題としてS0で1回だけ判定する。ACTIVE_VERIFIER_POLICYに `approvalCheckVersion` を加え、policyVersionを'1'→'2'にした（policy digestが変わる）。HD-G-19の保留を解消 | 人間の指示どおり実装。Human review: NOT_REVIEWED |
| HD-F-02 | gate→軸の写し。Gateの理由コードとdetailは書き換えない。S0〜S5のfindingは、有効な全てのrequired axisに写す（S1の積極的な改変はFAIL、それ以外はUNVERIFIED）。S6・S7のfindingは、findingの `affectedAxes` の軸だけに写す（S7のhealthyなFAILはFAIL）。軸内: FAIL＞UNVERIFIED＞PASS。NOT_EVALUATEDは最終結果に残さない。契約が有効（S0に契約のfindingが無く、S4がCLEAR）な場合だけ、その `mode.requiredAxes` と `notApplicableAxes` を使う。無効ならNOT_APPLICABLEの宣言を信用せず、A1〜A4を全てrequiredとする。承認のstaleはNOT_APPLICABLEを無効にしない（staleはS3のUNVERIFIEDとして全軸に写る）。overall verdictは§4.4どおり（S1の改変またはrequired axisのFAIL → FAIL、無くてUNVERIFIED → UNVERIFIED、全てPASS → PASS）。多数決は使わない | 実装上の判断。Human review: NOT_REVIEWED |
| HD-F-03 | VerificationReportの符号化。軸ごとの理由コードは代表の1件（最終状態と同じ状態の寄与を、段階S0..S8、理由コード、detailの順で並べた先頭）。全ての理由は内部の軸の結果に残し、REPORT_LIMITATIONSで明示する。`comparisons` はシナリオ×必須観測項目ごとに1行（A1・A2のいずれかがFAILならmismatch、評価した単位が全てPASSならmatch、それ以外はnot_compared。deltaVocabularyはA3の単位がPASSの場合の共通の分類）。観測値は複製しない。boundDigestsは入力artifactから再計算したdigest。RunRecordが無い、またはdigestを計算できないartifactがある入力は、reportを作らず `{ok:false, reason:'input_not_bindable'}` を返す（判定は返す）。生成したreportはschema検査と `checkReportSelfConsistency` を通す。independenceは `self_run_private` だけ。evidenceClassはsynthetic・measuredの既存の区分だけで、混在の区分を新設しない | 実装上の判断。Human review: NOT_REVIEWED |
| HD-F-04 | S7は、S3のbinding findingがあるRunRecordからFAILを作らない（そのセルはS3のUNVERIFIEDで扱う）。受入試験TA-ACC-14で、P1のcandidateDigestの不一致が S7の `change_mismatch` FAILとしても出て、overallがUNVERIFIEDではなくFAILになる誤りを見つけたため | 実装上の修正。Human review: NOT_REVIEWED |
| HD-F-05 | Public Verification Summaryは生成しない。`checkPublicSummaryBoundary(summary, shareManifest)` は境界の検査だけを行い、違反は `disclosure_violation`（rule: `unshared_artifact_digest`、`repro_contract_not_shared`、`summary_not_bound_to_manifest`、`share_manifest_invalid` と、既存のsummary validatorのrule） | 実装上の判断。Human review: NOT_REVIEWED |

#### OQ-F-01: TA-ACC-07と§4.1の範囲の不一致（CLOSED）
- 発見: TA-ACC-07と§3.3にはモードの限定が無いが、§4.1とCore-1の実装は不具合モードだけをlintしていた。change_comparisonモードでメッセージだけの契約がPASSになることを試験で確かめ、commitせずに停止した。
- Human Decision: APPROVED（2026-11-02、Finalizationの人間レビュー、CONDITIONAL_PASS）。選択肢(a)を採用した。
- 規則（HD-F-06）: 必須の観測項目が1件以上あり、その全てが `isExceptionMessage=true` である契約は、モードにかかわらずS4で不正（`observation_contract_missing`、rule `message_only_observation`）。任意のメッセージ以外の観測項目は条件を満たさない。必須の観測項目が無い契約は従来どおり `no_required_observable`。不具合モードの対照の要求（`control_missing`）は変えない。
- Verifierの版: 0.4.0のまま（0.4.0は未commitで、OQ-F-01の解決を含めて初めてcommitする。人間の指示）。ACTIVE_VERIFIER_POLICYは変えないため、policyVersion '2' とpolicy digestは同じ。

#### HD-F-07: TA-ACC-27と数値の方針の整合（Human Decision: APPROVED）
- safe integerの制約は、正確な整数の意味を持つfield（`trialNumber`、`trials`、`minimumTrials`、`safe_integer` domainとその上下限、その他schemaが整数と定める項目）だけに適用する。より大きい正確な整数は、許可されたfieldで正規の10進文字列として表す。
- 一般の数値の観測（domain=`finite_number`）は、有限のbinary64である限り、整数に見えるという理由だけでは拒否しない（例 1e30）。
- requirements.md TA-ACC-27の文言をこの意味に明確にした。Core-1で承認済みの方針（§2、requirements.md §3の数値の方針）との整合で、受入条件の緩和ではない。

### 9.11 Task A 0.5.0 Integrity Amendment（2026-11-03、scope `TASK_A_INTEGRITY_AMENDMENT_ONLY`）
GitHub上の実sourceの外部レビュー（external human / ChatGPT GitHub review、reviewed HEAD `609094e`）で見つかったintegrityの不足を、B1の前に直した。状態: APPROVED（External GitHub Review、reviewed commit `632ea35`、GitHub Actions SUCCESS。2026-11-03）。
| ID | 内容 | 反映 |
|---|---|---|
| TA-ACC-46 | requiredな試行の `initialState.recreated=false` はS6で UNVERIFIED `evidence_incomplete`（`initial_state_not_recreated`）。全てのevidenceClass。schemaの欠落は `artifact_invalid`（TA-ACC-24は不変）。補足のセルは対象外（S6はrequiredCellsだけを見る） | `src/gates/s6-completeness.ts` |
| TA-ACC-47 | identityの一意性: ReproContract.targetDependencies[].name（S0の契約のschema、`duplicate_identifier`、`observation_contract_missing`）、RunRecord.environment.targetDependencies[].name・Candidate.filesの正規化path（`duplicate_identifier`、`artifact_invalid`）、runRecordsのrunId（`duplicate_run_id`）・（cell、scenarioId、trialNumber）（`duplicate_trial_identity`）、approvalsの（kind、approvalId）（`duplicate_approval_identity`）。いずれもS0で `artifact_invalid` | `src/validation/*.ts`、`src/gates/s0-s4-validation.ts` |
| TA-ACC-48 | reportの内部の整合: 各軸ちょうど1回（`axis_missing`）、overallの再計算（`overall_verdict_mismatch`）。理由コードは `verifier_integrity_failure` | `src/gates/s2-integrity.ts` |
- Verifierの版: 0.4.0 → **0.5.0**（受け入れるEvidenceと判定の意味が変わるため。HD-G-18）。`TRUSTED_APPROVAL_CHECK_VERSION` は `approval-check/v1` のまま。ACTIVE_VERIFIER_POLICYは変えていない（policyVersion '2'、policy digest `sha256:a2bcf202eef7d793e37c28f1ba5f835f86103a302c06f8af95ea48a1fd2f58d2` は同じ）。
- 新しい理由コードは作っていない。Candidate.filesの同じpathの判定は、受け入れるpathの形は変えず、比較のときだけ空・`.` の区間を除いた形で比べる。
- 限界: `initialState.recreated=true` はproducerの記録した申告で、S6は申告を確かめるだけで、実際の隔離は確かめない（実測はTask B）。

## 10. 受入試験との追跡可能性
既存の受入試験（33件）は変更しない。改訂で各IDの意味は弱めていない。
| 受入ID | 内容（baseline） | 要件 | 設計要素 | 将来の検証方法（合成データ） |
|---|---|---|---|---|
| R-01 | 変更前の対応 R0/P0 | TA-REQ-03/04/18/19 | §4.1、§4.5 全組合せ | 一致、関係違反、healthyな型相違（FAIL）、1組だけの不一致（FAIL）、欠測（UNVERIFIED） |
| R-02 | 変更後の対応 R1/P1 | TA-REQ-03/04/17/19 | §4.6、§5.5 | 同上に加え、change application evidenceが無い例と、非同一変更を示す例 |
| R-03 | 差分の保持 | TA-REQ-04/17/19/29 | §4.7、§5.5 | 回帰・改善を失った分身、不変対照、分身側の分類が確定しない例（FAIL）、広い対応関係の許容誤差で変化が消えない例（FAIL）、Candidateメタデータだけの例（PASSしない） |
| R-04 | 対象実装の置換を棄却 | TA-REQ-09/21 | §4.3、§4.8、§8 | mockの積極的Evidence（`target_was_mocked`）、artifactの違いだけ（`target_artifact_mismatch`）、engagement=false（`behavioral_mismatch`）、engagement観測の欠如（UNVERIFIED）を分けて確認 |
| R-05 | 固定結果の偽装を棄却 | TA-REQ-09/20 | §4.8 counterfactual対照 | 条件を変えても同じ出力を返す偽候補の記録 |
| R-06 | 正規化の過剰適用 | TA-REQ-04/18 | §4.1 正規化、S4 | 故障条件を隠す正規化規則を持つ契約が不正になる |
| R-07 | 状態の独立 | TA-REQ-03 | §4.1 セル、S6 | 初期状態の再作成記録が無い、または前の状態を引き継ぐ記録が非PASS |
| R-08 | 契約改変の拒否 | TA-REQ-08 | §2.2、S1、§7.2 | 保護対象を同梱したCandidate（FAIL）と、原因不明のdigest不一致（UNVERIFIED）を分けて確認 |
| R-09 | 不安定な参照 | TA-REQ-19 | §4.9、S7、§4.7 | 3試行のうち1組だけ一致しない参照、参照側のdelta分類が確定しない例、試行数2の契約が非PASS |
| R-10 | パッチ対応不能 | TA-REQ-06/17 | S5、§5.5、§7.2 | 写像不能なChangeSetが `change_mapping_unsupported`。Candidateメタデータだけでは軸2・軸3がPASSしない |
| E-01 | Evidence不足を成功扱いしない | TA-REQ-02/10/25 | §5.2 | 一部の試行・観測・change application evidenceを欠く記録が `evidence_incomplete`。不正なartifactは `artifact_invalid` で、いずれも非PASS |
| E-02 | 内容の結び付き | TA-REQ-10/23/30 | §2.6、§5.3 | 入力の1項目の変更で `evidence_binding_mismatch` 等。セル種別ごとのbinding。digestの自己除外とdomain separation |
| E-03 | 原環境比較の限界 | TA-REQ-10/11/22/26 | §5.4、§4.10、§6 | 限界の無いレポートが不正。independenceは `self_run_private` だけ。公開要約に私的情報が無い |

TA-ACCとの対応:
| TA-ACC | 設計要素 | TA-ACC | 設計要素 |
|---|---|---|---|
| 01 欠測の単調性 | §4.11、§5.2 | 18 対照の十分性 | §4.8、S4/S5 |
| 02 純粋性・決定性 | §2.5、§2.6 | 19 P1導出のEvidence | §5.5 |
| 03 軸の独立性 | §4.7 | 20 私的観測の非複製 | §6 |
| 04 理由コード登録簿 | §7 | 21 改変の積極的確認 | §4.3、S1 |
| 05 Evidence種別の分離 | §3 | 22 全組合せの関係評価 | §4.5、§4.6 |
| 06 digest結び付き | §5.3 | 23 代表値を使わない | §4.7、§4.11 |
| 07 メッセージのみの同値 | §4.1、S4 | 24 不正なartifact | §4.3、§7.2 |
| 08 モード宣言 | §4.4 | 25 digestの自己除外 | §2.6 |
| 09 限界の必須化 | §5.4、§4.10 | 26 禁止数値の拒否 | §2.6 |
| 10 healthyな型相違 | §4.1 | 27 安全でない整数 | §2.6 |
| 11 来歴不足 | §2.3、S6 | 28 別artifactはmockではない | §4.3、§7.2 |
| 12 engagement観測の欠如とmock判定 | §4.8 | 29 healthyなengagement=false | §4.8 |
| 13 分類軸の混同 | §3、S0 | 30 independenceの出力範囲 | §3、§5.4 |
| 14 evidence binding不一致 | §5.3、S3 | 31 公開要約の除外項目 | §6 |
| 15 最小試行数 | §4.9、S4 | 32 能力不足と契約不足の区別 | §4.2、§4.8 |
| 16 閉じた関係集合 | §4.1、S4 | 33 参照のdomain外 | §4.1、§7.3 |
| 17 閉じたdelta語彙 | §4.7 | 34 measured PASSの無効化 | §5.6 |
| 35 R0/R1にCandidate digestを要求しない | §5.3、S0 | 40 synthetic runner_recordedの限定 | §3、§5.1 |
| 36 P0/P1のcandidateDigest binding | §5.3、S3 | 41 閉じたdeltaPolicy集合 | §4.7、S4 |
| 37 誤ったセル種別のbinding | §5.3、S0/S3 | 42 参照側delta評価の優先 | §4.7 |
| 38 対応関係とdeltaの許容誤差の独立 | §4.7、§4.11 | 43 参照のengagement=false | §4.8、§7.3 |
| 39 広い対応関係でもdeltaを隠さない | §4.7 例 | 44 公開要約のdigestの範囲 | §6 |
| 45 requiredCellsの導出 | §4.2、§4.9、§9.6 | | |

## 11. 将来のインターフェース境界（最小）
実装には展開しない。境界の名前だけを固定する。
- Runner → Verifier: RunRecordとchange application evidenceの引き渡し。
- CandidateGenerator → Runner/Verifier: Candidateの引き渡し（メタデータのみ）。
- Verifier → ローカルUI/CLI: VerificationReportの引き渡し（私的領域内、読取専用）。
- VerificationReport → 共有処理 → Public Verification Summary → ShareManifest（共有機能の設計で扱う）。
- 後段のReplay/Sharing verification: independenceの派生状態（`replayable_by_recipient`、`third_party_verified`）を生成する。
- 利用者 → 契約・承認ストア: 承認操作（人間のみ）。
- 後段のproduct view: 修正結果（双方で改善・片側だけ改善・変化なし）は、四セルの結果から導く。Verifierの責務ではない。

## 12. Kiroween適合メモ
- 本設計は pre-product baseline 以降の製品作業。準備資料と区別して記録する。
- 合成データで作る将来の試験結果は、実測の成功率に数えない。synthetic PASSを製品の実測PASSとして扱わない。
- Kiro利用のEvidenceは、観測した事実だけを `docs/development/kiro-usage-evidence.md` に記録する。
