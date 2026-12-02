# WP-D Production Binding B2-P3-C1 実装記録（HD-0036-B2-P3-C1-CODE-ONLY、コードのみ）

- 基準：71a7cbec2fb24b6bee8af8865ca61a2f88838d12。承認日 2026-11-24。Architecture A+F は第一候補のまま（Production での採用は未承認）。Execution Permission NOT_GRANTED。
- 表記：【事実】コード・試験で確認、【設計】今回の判断、NOT_PROVEN は実 OS・外部仕様が必要。Kiro の自己点検は独立監査ではない。

## 1. Policy Migration

- phase `wp-d-production-binding-b2-p3c1-code-only`、scope `WP_D_PRODUCTION_BINDING_B2_P3C1_CODE_ONLY`、basis 71a7cbe / human / 2026-11-24 / HD-0036-B2-P3-C1-CODE-ONLY。
- Denied 148 件は内容・順序とも不変（追加なし）。Allowed 7 件：probe_start_authority_contract_code、production_binding_b2_p3c1_tests、production_binding_b2_p3c1_mutation_tests、production_binding_b2_p3c1_test_amendment、hd_0036_b2_record、production_binding_b2_documentation、kiro_development_evidence。
- 例外は runner_controller_integration の 1 件、4 パス：`packages/runner-controller/src/reference-probe-start-authority.ts`、`packages/runner-controller/test/wp-d-start-authority.test.ts`、`packages/runner-controller/test/wp-d-readiness-boundary.test.ts`、`packages/runner-controller/test/reference-probe-boundary.test.ts`。
- 旧 P3-B Policy は `tools/prep/fixtures/wp-d-production-binding-b2-p3b-code-only-prep-policy.json` としてバイト完全一致で凍結（SHA-256 a8caff26f27c2662e1e61951b2393ddc063c71addf69eb37cdea06393d66a620、9,333 bytes）し、Retired へ移行。再有効化、名前だけの付け替え、新旧の Union は拒否（check.test）。prep-policy.json の他の key（schemaVersion、minimumNodeMajor、newWorkspaceMcpServersAllowed、baselineSha256 など）と key の順序は凍結 Fixture と同じ。IO Allowance、ISOLATED 規則、Production の Denied は不変。

## 2. Start Authority — `src/reference-probe-start-authority.ts`（新規、純粋）

- 状態は WeakSet で発行し、1 回だけ消費する（`start_authority_state_already_consumed`）。保証はこのモジュール・インスタンスの 1 プロセス内だけ（`IN_MEMORY_SINGLE_PROCESS_ONLY`、`perRunExclusivity: NOT_PROVEN`）。別プロセス・再起動をまたぐ Run の排他は Fake の lock と予約の答えに依存するだけ。
- 状態と前提条件（どの状態も Workload の開始を意味しない）：
  - IDLE →（AUTHZ_VERIFIED：Run・Nonce・Authorization 一致、ok）→ AUTHZ_VERIFIED →（JOURNAL_REPLAYED：この Run の記録なし。fencing epoch = 最後の epoch + 1。action ACQUIRE_LOCK_AND_RESERVE_RUN）→ JOURNAL_REPLAYED →（RUN_RESERVED：lock 取得、予約作成）→ RUN_RESERVED。ここまでの不成立はすべて REFUSED（状態なし、action なし）：別 Run / Nonce / Authorization、承認なし、Journal にこの Run の記録あり（再起動・Replay：再開しない）、破損・不明、他の Authority が lock を保持（2 つ目のインスタンスは何もしない）、予約が既存（Replay・二重開始）、lock / 予約の FAILED / UNKNOWN、古い epoch。
  - RUN_RESERVED →（RUNNER_READY：peer identity 一致 per Fake）→ RUNNER_CONNECTED →（GRANT_REQUEST）→ GRANT_RECEIVED →（SERIAL_STEP、action WRITE_COMMIT）→ COMMIT_REQUESTED →（COMMIT_RESULT PERSISTED）→ COMMIT_PERSISTED_PER_FAKE_PORT →（SERIAL_STEP）→ GO_ELIGIBLE_TEST_ONLY →（SERIAL_STEP、action WRITE_GO_INTENT）→（GO_INTENT_RESULT PERSISTED、action SEND_GO_TEST_ONLY）→ GO_REQUESTED_TEST_ONLY →（GO_DELIVERY_RESULT FAILED / UNKNOWN）→ GO_DELIVERY_UNKNOWN、または（START_ACK、action WRITE_ACK_CLAIM）→ RUNNER_START_CLAIMED_TEST_ONLY。
  - 予約の後の不成立はすべて HUMAN_GATE（終端。以後の event は新しい Gate 状態で受け、何も要求しない）。action は WRITE_GATE_RECORD と OPERATOR_NOTICE HUMAN_GATE_DECIDED（Workload 開始が UNKNOWN なら WORKLOAD_START_UNKNOWN も）。停止要求・削除・上書き・再試行の action は存在しない。
- SERIAL_STEP は Authority の直列キューの次の一歩。その間に受けた Gate はその場で HUMAN_GATE になるので、Gate の後に COMMIT・GO は出ない。Authority が見るのは受信順序だけで、外部の発生順序は `gateOccurrenceOrder: NOT_PROVEN`、Gate を受けていないことは Gate がないことの証明ではない（`gateAbsenceBeforeGo: NOT_PROVEN`）。
- 出力の開示：workloadStart（NO_GO_REQUESTED_BYPASS_NOT_EXCLUDED / UNKNOWN / RUNNER_CLAIMED_NOT_VERIFIED）、commitRecord、goMessage、startAllowed false、ackIsProofOfStart false、humanGateIsStop false、autoRetry NONE、goIsMessageNotOsEnforcement true、runnerGoBypassPrevention NOT_PROVEN、startCapabilityHolderRequired AUTHORITY_UID_ONLY、startCapabilityHolderBound false、trustBoundary。
- 定数：START_AUTHORITY_DRIVER_BOUND=false、START_CAPABILITY_HOLDER_BOUND=false、GO_IS_MESSAGE_NOT_OS_ENFORCEMENT=true、RUNNER_GO_BYPASS_PREVENTION='NOT_PROVEN'、START_CAPABILITY_HOLDER_REQUIRED='AUTHORITY_UID_ONLY'（要求事項で、Authority UID だけに権限があることを意味しない）。P3-B の START_AUTHORITY_OR_GATE_FENCE_BOUND=false と START_GRANT_AUTHORITY_BOUND=false は再 export だけ（P3-B のコードは不変）。
- PRODUCTION：startAuthority と assessAuthorityRestart は REFUSED。阻止条件 `production_start_authority_not_bound`、`runner_vm_capability_not_separated`、`start_capability_holder_not_bound`、`native_helper_not_bound`、`start_authority_or_gate_fence_not_bound`。

## 3. 競合の契約【設計】

- A Gate が COMMIT 前：COMMIT を要求しない、GO なし、HUMAN_GATE BEFORE_COMMIT。
- B COMMIT が FAILED / UNKNOWN：GO なし、HUMAN_GATE COMMIT_UNCONFIRMED、COMMIT の存在・不存在は NOT_PROVEN（FAILED_ / UNKNOWN_EXISTENCE_NOT_PROVEN）。答えの前の Gate も同じで、後から届く答えは何も変えない。
- C COMMIT 保存後・GO 前の Gate（COMMIT_PERSISTED、GO_ELIGIBLE、GO intent 要求後）：GO を出さず HUMAN_GATE AFTER_COMMIT_BEFORE_GO。COMMIT は削除・上書き・再利用せず PERSISTED_PER_FAKE_PORT_START_UNCONFIRMED のまま。GO intent の保存が FAILED / UNKNOWN なら GO を送らない。
- D GO 要求後の Crash：再起動後の `assessAuthorityRestart` は常に HUMAN_GATE（再開・再試行・新しい GO なし、新しい epoch）。GO intent が Journal にある／不明なら Workload 開始は UNKNOWN。ACK の記録があれば RUNNER_CLAIMED_NOT_VERIFIED。ABSENT は証明ではない。GO intent なしの ACK 記録は Bypass の疑い。
- E START_ACK：Runner の主張として記録（WRITE_ACK_CLAIM）。実 Workload の開始の証明ではない。GO を出していないのに届いた ACK は `runner_go_bypass_suspected`（Gate の後も）。
- F 受信順序：GO 要求の後に届いた Gate は、発生が先でも `gate_received_after_go_request` と `gate_occurrence_order_not_proven` で記録し、Workload 開始は UNKNOWN、Gate は停止ではない。Runner の接続終了（EOF）は GO を取り消さない（`eof_does_not_take_back_go`）。

## 4. 試験 — `test/wp-d-start-authority.test.ts`（新規、11 件、合成データ、ファイル操作なし）

- 正常対照、Trust Boundary と GO 迂回、A〜C、GO 配送、Gate と GO の競合、受信順序、Crash（8 通りを Fake Journal で）、二重開始・Replay・Fencing、Closed Schema（14 種類の event ごとに未知 key・欠落 key・他 event の項目・型違い・入れ子、未知 kind、plain data でない値）。すべて status、rule、action を照合。
- 境界試験：`wp-d-readiness-boundary.test.ts` に import（`./canonical-digest.ts`、`./reference-probe-start-protocol.ts`）と利用者、`reference-probe-boundary.test.ts` にモジュール名 1 件。

## 5. NOT_PROVEN / NOT_RUN

- Authority の単一 Writer 性、Runner の GO 迂回防止（権限分離）、実 OS 上の Lock、Peer Identity、Journal の永続性、Start / Gate の実 OS 競合解決、別プロセス・再起動をまたぐ Run の排他性：NOT_PROVEN。実 Workload の開始：NOT_RUN。Native Helper との通信は Fake のみ。

## 6. HD-0036-B2-P3-C1-A1 Human Gate Terminality & Schema Immutability Closure（基準 d10e5cc）

第 2 節の「HUMAN_GATE（終端。以後の event は新しい Gate 状態で受け、何も要求しない）」は本節の契約が置き換える。

- 再現（修正前、合成データ、純粋関数のみ）：Runner 接続後に Gate、同じ正しい START_ACK を新しい Gate 状態で 10 回送ると、10 回とも WRITE_ACK_CLAIM と RUNNER_GO_BYPASS_SUSPECTED。公開された `START_AUTHORITY_EVENT_FIELDS.SERIAL_STEP.epoch` を置き換えられ、epoch 0 が受理された。修正後：1 回目だけ記録と通知、2〜10 回目は action なし。置き換えは TypeError、epoch 0 は拒否。
- Human Gate の終端性の最終契約【設計】：Gate の後、Commit・GO・Retry・Recovery・停止の action は一切出さない。唯一の例外は観測の記録：この Run の正しい（Run・Nonce・Epoch 一致）START_ACK で、まだ記録していないものを 1 回だけ記録する（WRITE_ACK_CLAIM、GO を送っていなければ RUNNER_GO_BYPASS_SUSPECTED も。rule `start_ack_observation_recorded_once`）。以後の START_ACK は `start_ack_duplicate_ignored`（action なし）。一致しない ACK は `start_ack_binding_or_epoch_mismatch_ignored`（action なし、記録の 1 回を消費しない）。それ以外の event はすべて action なし。
- 状態に `ackClaim`（NONE / RECORDED_ONCE）を追加。Gate の前に受理した ACK（GO 後の RUNNER_START_CLAIMED_TEST_ONLY、GO 前の Bypass の Gate）も RECORDED_ONCE にし、Gate の後の再送は重複。稼働中の 2 回目の ACK は `start_ack_twice` / `start_ack_duplicate_ignored` の Gate で、記録を要求しない。再起動の Gate は Fake Journal に ACK の記録があれば RECORDED_ONCE、ABSENT / UNKNOWN なら NONE（1 回だけ記録できる）。ACK は Runner の主張のままで、起動の証明にしない（ackIsProofOfStart false）。
- 重複排除の範囲：出力 `ackDeduplication: IN_MEMORY_SINGLE_PROCESS_ONLY`。同じ発行済み状態の連鎖の中だけで、別プロセス、Fake Journal が示す範囲を超える再起動、別モジュール・インスタンスをまたぐ重複排除は NOT_PROVEN。
- Schema の不変性【設計】：外側の表と 14 種類の event それぞれの field 表を freeze。公開された表から検証関数の置き換え、削除、再定義、追加、event 種類の追加は TypeError（試験）。受理条件は変更なし。
- 試験：`wp-d-start-authority.test.ts` 11 → 15 件（Gate 後の ACK 1 / 2 / 3 / 10 回、Gate 前に受理した ACK の再送、GO 要求前・後の ACK、不一致 ACK、Crash 相当の再起動 Gate、Schema の上書き試行と 14 種類の回帰、PRODUCTION 拒否）。
- Mutation（逐次実行のみ）：既存 518 件を維持（付け直しなし）。新規 11 件（B01〜B11：重複判定の除去、記録済みの印の欠落、Gate 前の ACK・再起動の印の欠落、不一致 ACK での消費、内外の freeze の除去、重複時の記録・通知の再発行、稼働中の 2 回目の ACK）は 11 件とも振る舞いで検出。合計 529 件、生存 0、source と作業ツリーを復元（SHA-256 照合）。
