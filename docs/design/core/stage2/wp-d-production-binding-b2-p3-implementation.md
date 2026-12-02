# WP-D Production Binding B2-P3 実装記録（HD-0036-B2-P3-B-CODE-ONLY、コードのみ）

- 基準：1506f0c340890733e3c12a138b416b5a2297728f。Architecture D は設計候補のまま（Production での採用は未承認）。Execution Permission NOT_GRANTED。
- 表記：【事実】コード・試験で確認、【設計】今回の判断、NOT_PROVEN は実 OS・外部仕様が必要。Kiro の自己点検は独立監査ではない。

## 1. Handoff 契約 — `src/reference-probe-handoff.ts`（新規、純粋）

- 3 つの記録、ファイル名は固定、それぞれ 1 回だけ書く：`01-watch-started.json`（seq 1、prev GENESIS）、`02-start-decision.json`（seq 2、prev = 01 の digest、Run ごとに 1 つの排他的 Decision Slot）、`99-human-gate.json`（seq 3、prev = 02 の digest）。
- 共通項目：schema、version（1）、seq、runId、nonceDigest、authorizationDigest、bootSessionId、watchdogSession、handoffRootIdentity、runDirectoryIdentity、prev、digest（digest を除いた canonical JSON の SHA-256）。
- 固有項目：01 は lifecycleIdentity、watchStartedDigest、watchStartedReceiptDigest。02 は decision（START_GRANT / BEFORE_START_GRANT_GATE）、observedRegistration（source、claimDigest、trust）、grant（SINGLE_START / NONE）、gateReasons。START_GRANT は `RUNNER_REGISTRY_CLAIM` / `RUNNER_CLAIM_NOT_VERIFIED`、SINGLE_START、gateReasons 空。Gate は grant NONE、gateReasons 1 件以上、claim は NONE / NOT_RECORDED / NOT_OBSERVED か未検証の claim。99 は phase（BEFORE_START_GRANT / AFTER_START_GRANT）、reasons、lifecycleGateDigest（`NOT_RECORDED` は GATE_PERSISTED_PER_PORT 以外のときだけ）、gatePersistence。canonical JSON に null はないので、ない値は `NOT_RECORDED` などの固定値で表す。
- 制約：canonical JSON（key は sort 順）、終端の改行 1 つ、4 KiB 以下、不明・欠落 key、型、schema / version、seq、digest、prev の連鎖、記録の欠落（02 だけ、99 だけ）、同名ファイルの重複（02 が 2 件＝二重決定）、Run / Nonce / Authorization / Boot Session の不一致（`handoff_replay_or_foreign_record`）、Watchdog Session と identity の不一致、99 の phase と 02 の decision の不一致を拒否する。
- `verifyHandoffSet` の結果：NONE / WATCH_STARTED_ONLY / START_GRANTED / GATED_BEFORE_START_GRANT / GATED_AFTER_START_GRANT / INVALID。どれも authenticity NOT_PROVEN、issuer NOT_BOUND、rootBinding NOT_BOUND、durability NOT_PROVEN_ON_REAL_OS、exclusivityOnRealFileSystem NOT_PROVEN。digest が正しいことは、偶発的な変更に対する完全性だけを意味する（整合的に偽造された grant は検証を通る。試験で固定）。
- `HANDOFF_ISSUER_BOUND=false`、`HANDOFF_ROOT_BINDING_BOUND=false`。

## 2. Start Decision Protocol — `src/reference-probe-start-protocol.ts`（新規、純粋）

- 状態は WeakSet で発行し、発行していない状態（複製・偽造・origin の書き換え）は `start_state_not_issued`。イベントは閉じた形の plain data、出力は次の状態と action（データ）。Callback はない。`START_PROTOCOL_DRIVER_BOUND=false`、`START_GRANT_AUTHORITY_BOUND=false`。PRODUCTION は状態を発行せず REFUSED。
- Watchdog：IDLE → AUTH_VERIFIED → FACTS_COLLECTED → CONSUMED → LIFECYCLE_CREATED → WATCH_STARTED_PERSISTED → HANDOFF_01_PERSISTED → AWAITING_REGISTRATION_CLAIM → START_DECISION_GRANTED → MONITORING。どこからでも HUMAN_GATE（終端）。
  - Decision Slot（EMPTY / CLAIMED_START_GRANT / CLAIMED_BEFORE_START_GRANT_GATE）は最初の決定が占める。Grant は 01 の保存と、この Run・Nonce・Authorization の登録主張があるときだけ要求し（action WRITE_START_DECISION START_GRANT）、要求した時点で Slot は Grant のもの。
  - Slot が空のまま 01 以降で Gate になると、Gate が Slot を占める（WRITE_START_DECISION BEFORE_START_GRANT_GATE）。以後 Grant の要求は存在しない（HUMAN_GATE は終端）。
  - Grant を要求した後、または Grant の書き込み結果が UNKNOWN / FAILED のときの Gate は AFTER_START_GRANT（WRITE_HUMAN_GATE_99 だけ。02 を二度目に要求しない）。
  - 01 の前の Gate は記録を要求しない（Runner は 01 がないので登録しない）。
  - 保存結果が PERSISTED_PER_PORT 以外、Crash、Timeout、順序違反、不正な答えはすべて HUMAN_GATE。自動復旧なし。DONE、Signal、VM 操作はない。
  - 登録主張は Runner の registry で、`RUNNER_CLAIM_NOT_VERIFIED` として照合だけに使う（Trusted に昇格しない）。
- Runner：IDLE → AUTH_VERIFIED → HANDOFF_01_VERIFIED →（registry の読み取り：自分の nonce がすでに消費済み、重複がある、2 回目の読み取りは拒否）→ REGISTERED_TEST_ONLY → START_DECISION_VERIFIED →（もう一度読んでも START_GRANTED のまま）→ START_ELIGIBLE_TEST_ONLY。どこからでも REFUSED（終端）。startAllowed は常に false、startRaceWithLaterGate NOT_PROVEN。保存結果 UNKNOWN は許可の条件に使わない。

## 3. 排他性の保証範囲と NOT_PROVEN

- 設計した保証：1 つの Run の Decision Slot は 1 つで、Grant と起動前 Gate は同じ Slot の別の値（記録の集合として両立しない。2 件の 02 は無効）。Watchdog の状態機械は Slot を一度だけ占め、Gate の後に Grant を要求しない。Runner は 02 が START_GRANT で、99 がないときだけ Eligible（2 回の読み取り）。
- NOT_PROVEN：実 Filesystem 上の排他作成・永続性・同時起動（単一 Writer であること）、記録の発行者（同一 uid による整合的な偽造）、Root の Binding、実際の Runner 起動と後の Gate との競合（Human Gate は停止機能ではない）。

## 4. 試験

- `test/wp-d-handoff.test.ts`（3 件）、`test/wp-d-start-protocol.test.ts`（7 件）、共通の合成記録 `test/support/handoff-fixtures.ts`。ファイル操作なし。
- Failure Case（結果と理由の rule を確認）：Grant より先に Gate、Grant の後の Gate、同じ Run の Grant と Gate の二重決定、Start Decision の重複、部分書き込み（torn）、保存結果 UNKNOWN、01 なし、02 なし、Digest 不一致、別 Run・別 Nonce、別 Authorization、Boot Session 不一致、Sequence Gap、prev 不一致、Registry の偽造された主張、Replay（Handoff と Registry）、Watchdog の Crash、Runner の Crash、Timeout、PRODUCTION、発行していない状態（TEST 結果の流入）。
- 境界：`wp-d-readiness-boundary.test.ts` に新規 2 モジュールの import と利用者、`reference-probe-boundary.test.ts` にモジュール名 2 件。

## 5. Mutation（逐次実行のみ）

- 既存 400 件：すべて維持（付け直しなし）。振る舞い 368（既存 363 ＋ P3-A 5）、静的・ソース照合 21、等価・定数 Assertion 1（Q10）。
- 新規 31 件（H01〜H15 Handoff、S01〜S16 Protocol）：31 件とも振る舞いで検出。対象：Gate 後の Grant（S01）、Decision の重複（S02、H01）、Registry の主張の昇格（S03、H10）、Run / Nonce Binding の除去（S04、S05、H04〜H07）、Digest Chain の無視（H03、H08）、保存 UNKNOWN からの前進（S06、S07、S12）、PRODUCTION の拒否の解除（S08、S09）、Gate 後の 99 を許可扱い（S10）、Replay（S11）、startAllowed（S13）、Gate の phase（S14、H09）、最後の読み直し（S15）、発行の確認（S16）、Schema（H02、H11〜H15）。
- 合計 431 件、生存 0。各 mutant の後と各塊の後に source の SHA-256 と作業ツリーの差分を照合した。

## 6. HD-0036-B2-P3-B-A1 State Replay & Human Gate Persistence Closure（基準 e956000）

第 2〜5 節は P3-B 時点の記録で、以下の点は本節が置き換える（「Grant の書き込み結果が UNKNOWN / FAILED のときの Gate は WRITE_HUMAN_GATE_99」は廃止）。

- 再現（修正前、合成データ、純粋関数のみ）：同じ AWAITING 状態から START_GRANT と BEFORE_START_GRANT_GATE の両方の書き込み要求、Grant 書き込み FAILED の後に WRITE_HUMAN_GATE_99、未知 key 付きの event から START_GRANT、Runner の古い状態の再利用で 2 回 ADVANCED。修正後はいずれも起きない。
- 1 回だけの使用（Linearity）【設計】：発行済みの状態は 1 回だけ step できる。公開の入口（`stepWatchdogStart`、`stepWatchdogStartDecisionWritten`、`stepRunnerStart`）が発行の確認の後に消費済みを確認し、消費を記録する。2 回目は `start_state_already_consumed` で REFUSED、action なし、状態なし（Gate の状態なら `human_gate_terminal` も付ける）。内部の委譲（決定の書き込み結果）は入口で 1 回だけ確認する。終端（HUMAN_GATE、Runner の REFUSED）でも step ごとに新しい状態を発行するので、終端のまま次の event を受けられ、古い状態は再生できない。
  - この関数は数学的に純粋ではない：モジュール内の WeakSet を読み書きする、メモリ上の線形性の制約（`START_STATE_LINEARITY = 'IN_MEMORY_SINGLE_PROCESS_ONLY'`、step の出力 `linearity`）。保証はこのモジュール・インスタンスが 1 つのプロセスで発行した状態に限る。再起動、別プロセス、別のモジュール・インスタンス、同じ Run に対する 2 回目の `startWatchdogProtocol` は対象外（`perRunExclusivity: 'NOT_PROVEN'`）。実 Filesystem の排他性と単一 Writer は NOT_PROVEN のまま。
- Human Gate の記録【設計】：Watchdog の状態に `decision02`（NOT_REQUESTED / REQUESTED_ANSWER_PENDING / PERSISTED_PER_PORT / WRITE_FAILED_ABSENT_PER_PORT / WRITE_UNKNOWN_MAY_EXIST_OR_NOT）と `gateRecord`（NO_GATE / REQUESTED_02_BEFORE_START_GRANT_GATE / REQUESTED_99 / PERSISTED_PER_PORT / NOT_PERSISTED）を追加。step の出力で `gateDecided`（決定）と `gateRecord`（記録）を分ける。
  - 99 は Grant の 02 が Gate より前に PERSISTED_PER_PORT と答えられたときだけ要求する。
  - Grant の答えを待っている間の Gate（02 は存在するかもしれないし、しないかもしれない）、FAILED（Port によれば 02 なし）、UNKNOWN（02 はあるかもしれないし、ないかもしれない）では 99 を要求しない。gatePhase は AFTER_START_GRANT（Grant は決定済み）。Operator へ HUMAN_GATE_DECIDED と HUMAN_GATE_RECORD_NOT_PERSISTED を出す。rule はそれぞれ `start_decision_02_unconfirmed_gate_not_recordable`、`start_decision_02_absent_gate_not_recordable`、`start_decision_02_existence_unknown_gate_not_recordable` と `human_gate_record_not_persisted`。01 の前の Gate は `human_gate_no_handoff_record`。
  - Gate の後に届いた Grant の答えは `decision02` に残すだけで、99 は後から要求しない（自動再試行なし）。
  - 02 Gate の答えと 99 の答え（新しい event `HUMAN_GATE_WRITTEN`）は 1 回だけ受け付け、PERSISTED_PER_PORT 以外なら HUMAN_GATE_RECORD_NOT_PERSISTED。2 回目は `start_decision_answer_unexpected` / `human_gate_answer_unexpected`。
  - 02 を独立に読み直す手段は接続していない（`decision02ReadBack: 'NOT_CONNECTED'`）。gateRecord PERSISTED_PER_PORT も Port の答えであり、記録の存在は NOT_PROVEN。
  - `reference-probe-handoff.ts` に `buildHumanGateRecordAfterDecision` を追加：読み取った集合（01 と 02、99 なし）を検証し、02 の digest を prev にした 99 だけを作る。02 なし（`human_gate_99_decision_02_absent`）、無効な集合（`human_gate_99_decision_02_not_verified`）、99 がすでにある（`human_gate_99_already_present`）、phase が decision と合わない、項目が不正、作った 99 が集合を完成させないときは作らない。02 は呼び出し側が読んだテキスト（`decision02Reader: 'CALLER_SUPPLIED_NOT_INDEPENDENT'`、authenticity NOT_PROVEN）。
- 閉じた Event Schema【設計】：Watchdog 14 種類、Runner 6 種類の event ごとに key の集合と値の形を固定（入れ子の claim は authorizationDigest・claimText・nonceDigest・runId の 4 つの文字列）。違反は Watchdog で Human Gate、Runner で REFUSED。rule：`start_event_not_plain_data` / `runner_event_not_plain_data`、`*_event_kind_unknown`（従来の out_of_order も付ける）、`*_event_keys_invalid:<kind>`（未知・欠落 key、他の event の項目）、`*_event_field_invalid:<kind>.<field>[.<detail>]`（型・入れ子）。persistence は従来どおり `persistence_answer_invalid`、registry の読み取りは `registry_reading_invalid`（各要素は sha256 digest の形）。Gate の中での不正な event は Gate のまま（`human_gate_terminal` と schema の rule）。
- 試験（合成データ）：`wp-d-start-protocol.test.ts` 7 → 13 件、`wp-d-handoff.test.ts` 3 → 4 件。必須ケース：同じ状態から 2 回の Grant、同じ状態から Grant と Gate、Gate 発行後の古い状態からの Grant、Runner の古い状態の再利用、Grant 書き込み FAILED、UNKNOWN、02 なしでの 99 生成、02 を確認できない Gate、未知 key、不正な入れ子 claim、正常な逐次遷移、正常な Human Gate、PRODUCTION の拒否。既存試験は 1 回だけの使用に合わせ、終端の確認を新しい状態で連鎖させ、FAILED / UNKNOWN 後の 99 の期待を廃止。
- Mutation（逐次実行のみ）：既存 431 件を維持し、P3-B の S01・S07・S14・S16 は変更した行に同じ変異で付け直し。新規 33 件（L01〜L08 単一使用、G01〜G13 Gate の記録、C01〜C12 Schema）は 33 件とも振る舞いで検出。合計 464 件、生存 0、すべての source を復元（SHA-256 照合）。
- NOT_PROVEN のまま：プロセス・再起動・モジュール・インスタンスをまたぐ Replay と Run ごとの排他性、実 Filesystem の排他作成・永続性・単一 Writer、02 の独立した読み直し、記録の発行者と真正性、Root の Binding、実 Runner 起動と後の Gate の競合。

## 7. HD-0036-B2-P3-B-A2 Late Grant Visibility & Decision02 Uncertainty Closure（基準 7d0d2bd）

第 6 節の `WRITE_FAILED_ABSENT_PER_PORT` /「FAILED（Port によれば 02 なし）」と、FAILED / UNKNOWN の rule 名は本節が置き換える。

- 再現（修正前、合成データ、純粋関数のみ）：Grant の 02 を要求 → 答えの前に Gate → 後から PERSISTED_PER_PORT。Watchdog は HUMAN_GATE のまま action なしで、競合を示す値がない。01 と 02 だけを読む Runner は START_ELIGIBLE_TEST_ONLY。FAILED は `WRITE_FAILED_ABSENT_PER_PORT`（不存在扱い）。`buildHandoffRecord` / `parseHandoffRecord` に constructor・toString・__proto__・hasOwnProperty を渡すと TypeError、通常の未知 Kind は parse で TypeError。
- Late Grant【設計】：Watchdog の状態と出力に `grantGateConflict`（NONE / POSSIBLE_UNRESOLVED / UNRESOLVED_LATE_GRANT_PERSISTED）を追加。
  - Grant を要求し 02 が未確認（答え待ち・FAILED・UNKNOWN）のまま Gate になると POSSIBLE_UNRESOLVED。rule `start_grant_gate_conflict_unresolved`、Operator へ `START_GRANT_GATE_CONFLICT_UNRESOLVED`。
  - Gate の後に届いた PERSISTED_PER_PORT は UNRESOLVED_LATE_GRANT_PERSISTED。rule `late_start_grant_after_human_gate`、`late_grant_not_a_gate_release`、`decision02_cannot_prove_gate_absence`。Gate は解除しない（出力 `humanGateRelease: 'NONE'`、HUMAN_GATE のまま）。99 の自動書き込み、自動 Recovery は追加しない。一度 UNRESOLVED になった競合は以後の event で NONE に戻らない。
  - Runner の出力に `gateAbsence: 'NOT_PROVEN'` と `startPrerequisite: 'INDEPENDENT_START_AUTHORITY_OR_GATE_FENCE_NOT_BOUND'`。Eligible の rule に `gate_absence_not_proven_from_handoff`、`independent_start_authority_or_gate_fence_required`。`verifyHandoffSet` の結果にも `gateAbsence: 'NOT_PROVEN'`（99 がない集合は Gate がないことを示さない）。startAllowed は常に false。
  - 契約：`START_REQUIRES_INDEPENDENT_START_AUTHORITY_OR_GATE_FENCE = true`、`START_AUTHORITY_OR_GATE_FENCE_BOUND = false`。Production 実行の前に、独立した Start Authority か Gate Fence が必要。本段階では何も Binding しない。実 Filesystem 上の競合は未解決（NOT_PROVEN）。
- Decision02 の不確実性【設計】：`decision02` は Port の答え（原因）だけを表す：NOT_REQUESTED / REQUESTED_ANSWER_PENDING / PERSISTED_PER_PORT / WRITE_FAILED_PER_PORT / WRITE_UNKNOWN_PER_PORT。出力の `decision02Existence`（NOT_REQUESTED / UNPROVEN_ABSENT_PARTIAL_OR_COMPLETE / PRESENT_PER_PORT_NOT_READ_BACK）が 02 について言えることを表す。答え待ち・FAILED・UNKNOWN はどれも UNPROVEN_ABSENT_PARTIAL_OR_COMPLETE（途中失敗で部分的な 02、または完全な 02 が残り得る）。rule `start_decision_02_existence_unproven`。FAILED と UNKNOWN の原因の rule は分ける：`start_grant_not_persisted` / `start_decision_02_write_failed_gate_not_recordable` と `start_grant_persistence_unknown` / `start_decision_02_write_unknown_gate_not_recordable`。独立 Reader は未接続（`decision02ReadBack: 'NOT_CONNECTED'`）なので、存在も不存在も確定しない。Human Gate を維持し、99 は生成しない。
- Kind の検証【設計】：`isHandoffKind` を追加（3 つの own key だけ、`Object.hasOwn`）。`buildHandoffRecord` は undefined、`parseHandoffRecord` は `handoff_kind_unknown` を返す（例外なし）。
- 試験（合成データ、ファイル操作なし）：`wp-d-start-protocol.test.ts` 13 → 15 件、`wp-d-handoff.test.ts` 4 → 5 件。
  - 統合 Fake：W の書き込み action を試験側のメモリ上のリストへ適用し、同じリストを R が読む。Late Grant で W は HUMAN_GATE と UNRESOLVED_LATE_GRANT_PERSISTED、R は START_ELIGIBLE_TEST_ONLY（startAllowed false、gateAbsence NOT_PROVEN）という認識の不一致を再現。終端性（以後の event で action なし、競合維持）、答え前の Gate 状態の Replay 拒否、PRODUCTION 拒否、Gate なしの対照を確認。
  - FAILED / UNKNOWN × Gate の前後 × 残るもの（完全な 02 / 部分的な 02 / なし）：完全な 02 なら R は Eligible で W は POSSIBLE_UNRESOLVED、部分的なら R は `handoff_record_torn` で拒否、なしなら `start_decision_absent`。
  - Unknown Kind：constructor、toString、__proto__、hasOwnProperty、valueOf、isPrototypeOf、通常の未知 Kind、小文字、空文字、数値、undefined、null、オブジェクト、配列。
- Mutation（逐次実行のみ）：既存 464 件を維持し、A1 の G04・G07 は変更した行に同じ変異で付け直し。新規 19 件（K01〜K10 Late Grant、F01〜F05 Decision02、U01〜U04 Kind）は 19 件とも試験で検出（K07〜K09 は開示値の変異）。合計 483 件、生存 0、すべての source を復元（SHA-256 照合）。
- NOT_PROVEN のまま：実 Filesystem 上の Grant と Gate の競合、02 の独立した読み直し（存在・不存在・部分書き込み）、独立した Start Authority / Gate Fence（未設計の Binding）、プロセスをまたぐ Replay と Run ごとの排他性、記録の発行者と真正性。
