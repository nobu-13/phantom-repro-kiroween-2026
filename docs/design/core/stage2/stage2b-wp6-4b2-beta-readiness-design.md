# Stage 2B WP6-4B2-β Production Readiness 設計と F-64B-9 補正計画

- 状態: **設計だけ・未承認・未実装・未実行**。HD-0013 が認めた WP6-4B2-β の設計準備の成果物。
- Implementation-Authorized: NO。Execution-Authorized: NO。
- 基準: HEAD `3be4bc852e78f9b8fea2091bd06413e6ba449188`（HD-0013 の記録）。監査済みの実装 HEAD は `e2e933b`。Policy の SHA-256 `24366323…701755`。
- この文書のために、Source・Test・Policy は変更していない。Test と Mutation も実行していない。根拠は Source・Test・Decision・Policy・既存の設計書の読み取りだけ。
- 既存の設計書（`stage2b-wp6-4b2-design.md`）は変更していない。本文書は、その §1〜§7 を source の読みで詰め直し、誤りを §0.2 で訂正する。
- 根拠の区分:
  - **VERIFIED BY SOURCE**（`path` の関数を読んで確かめた）
  - **VERIFIED BY PREVIOUS TEST EVIDENCE**（HD-0009〜HD-0012 の synthetic な試験の記録。production の Evidence ではない）
  - **NOT_TESTED**（試験を設計したが未実行）
  - **NOT_PROVEN**（合成の試験や読みでは証明できない）
  - **OPEN**（Human の決定が要る）

## 0. 要約と訂正

### 0.1 要約

1. **F-64B-9 は、lease が EXECUTION に残るだけの問題ではない。** S7 では、ledger の write-ahead（TRANSITION と RESOURCE_INTENT）が lease の permit より前にある。
   - permit が拒否されると、ledger は「作る予定の VM がある」と記録し、lease はその VM の cleanup target を持たない。その結果、S10 が `no_resource_intent` か `no_cleanup_target` で止まる。
   - 推奨は **案 C**: 拒否の経路を 1 つにまとめて縮めることと、順序を「permit → ledger → effect」に変えることを合わせ、ledger の書き込みの失敗は RECOVERY_REQUIRED にする（§2）。
2. Production Authority の根は、`instanceof` と静的な呼び出し元の固定だけでは示せない（N-P1-11、N-P1-12）。
   - 推奨は、**署名された一回限りの Human Authorization を根**にし、それを brand 済みの registry の durable な nonce の消費と、registry の anchor の署名で固定すること。
   - 同じ process の中の任意の code に対する完全な防御は、この方式では残る（§3、OPEN）。
3. production の transport は `AsyncRealLimaTransport` の第 3 の構築の経路として作る必要がある（N-B7 のため）。この変更は B2 と共有する module の authority の境界を変える。
   - **REAL_GATED とは別の authority の値**にすることを推奨する（§4.2）。B2 の REAL_GATED を検査する箇所と混同しないため。
   - この型の変更は、boundary の test（R-D7）の変更と HDR-02 案 A の Policy の文言を要る。
4. production の effect の最小の範囲は `version`・`list`・`create`・`delete` の 4 つ。前の設計書の「`list`・`create`・`delete` の 3 つ」は `version` が抜けていた（§0.2）。S8・S9 は含めない。
5. 実装の承認は 5 つの Human Decision に分ける（§8）。今すぐ判断できるのは、F-64B-9 の TEST-only の補正（HD-A）だけ。

### 0.2 前の設計書（`stage2b-wp6-4b2-design.md`、`5671252`）の訂正

| 箇所 | 前の記述 | 訂正 | 根拠 |
| --- | --- | --- | --- |
| §2.4、W-1 | production effect は `list`・`create`・`delete` だけ | **`version` も要る**。S4 の preflight は `limactl --version` を発行し、lease の S4 の計画は `['version', 'list']` | VERIFIED BY SOURCE: `src/lima-backend.ts` の `preflight`（`this.#run('version', …)`）、`src/runtime-validation-lease.ts` の `LEASE_EFFECT_PLAN.LIMA_INSPECTED` |
| §3.1 | `fromRunLease` で REAL_GATED を作る | REAL_GATED と同じ値にすると、B2 の REAL_GATED を前提にする検査と混同する。別の値を推奨（§4.2） | VERIFIED BY SOURCE: `src/async-process-transport.ts` の `#executionPermitted`、`src/lima-backend.ts` の `limaBackendProvenance`（`realTransport: authority === 'REAL_GATED'`） |
| §4.1 | F-64B-7 の範囲は Gate 2〜4 | permit の前の別の拒否（F-64B-9）と、S10 の同じ形の順序（F-64B-11、新規）がある | §2 |

## 1. HD-0013 と既存の Decision の整合

| 確認 | 結果 |
| --- | --- |
| HD-0013 の記録 | `docs/design/core/stage2/decisions/HD-0013.md`、commit `3be4bc8`。監査済みの HEAD `e2e933b` の上の単独の commit。差分はこの 1 file だけ（VERIFIED BY SOURCE: `git diff --name-only e2e933b 3be4bc8`） |
| F-64B-9 の重さ | 実装報告（`e2e933b`）は P3。**HD-0013 は P2 とし、production authority の実装の前に直す対象とした**。本文書は HD-0013 に従い P2 で扱う |
| WP6-4B2-β | HD-0011、HD-0012、HD-0013 のどれも実装を承認していない。本文書は設計だけ |
| HDR-02 | HD-0006〜HD-0008 で WP6-4A・WP6-4B1 の範囲は案 B。WP6-4B2-β の案 A は未決。過去の案 B は再審査しない |
| HD-0004（HDR-33） | TEST の lease の静的な固定だけを承認し、production lease の発行は「今回承認しない」。N-P1-12 は残す |
| HD-0003（HDR-36） | WP6-1d-B の constructor の強化を承認。production の registry の authority（WP6-5R）は未決 |

## 2. B. F-64B-9 Correction Specification

### 2.1 Root Cause（VERIFIED BY SOURCE: `src/runtime-validation-phase-b-driver.ts` の `createVmPhaseBForTests`、`src/runtime-validation-lease.ts` の `requestLeaseStep`）

`createVmPhaseBForTests` の処理の順序は次のとおり。

| # | 処理 | 失敗のときの戻り値 | lease の変化 | ledger の変化 |
| --- | --- | --- | --- | --- |
| R0 | `stateOf(gate)` | `driver_not_begun` | なし（driver の状態がない） | なし |
| R1 | `serial`（一度に 1 step） | `driver_busy` | なし | なし |
| R2 | backend・writer・公開の記録がある | `not_published` | **なし（EXECUTION のまま）** | なし |
| R3 | Gate 1 | `host_binding:*` | CLEANUP_ONLY（S7） | なし |
| R4 | Gate 2〜4 | 各 rule | CLEANUP_ONLY / RECOVERY_REQUIRED（HD-0012） | なし |
| R5a | `transition(ready → starting)` | `ledger_intent_refused` | **なし** | 書けなかった（または途中まで） |
| R5b | `appendLedger(RESOURCE_INTENT)` | `ledger_intent_refused` | **なし** | **`starting` で、資源の intent がない** |
| R6 | `requestLeaseStep(VM_CREATED)` | lease の rule | lease の規則による（違反なら CLEANUP_ONLY） | **TRANSITION と RESOURCE_INTENT が書かれた後** |
| R7 | `bindCreatePermit` | `step_failed` | permit を FAILED で完了（NOT_ISSUED） | intent あり |

問題は次の 3 つ。

1. R2 と R5 は lease を縮めない。R2 は lease の順序の違反（`step_out_of_order` は lease の中では `violation` で縮める）と同じ性質なのに、扱いが揃っていない。
2. R6 では ledger に RESOURCE_INTENT があるのに、lease は S7 の permit を出さず、`cleanupTarget` も記録しない（`requestLeaseStep` は permit を出すときにだけ `cleanupTarget` を記録する）。その後の S10 の動きは次のとおり。
   - `deleteVmPhaseBForTests` は ledger の状態を `cleaning` に進め、DELETE_REQUESTED を書いてから permit を求める。
   - lease は `no_cleanup_target` で拒否する。
   - ledger には DELETE_REQUESTED が残り、run は閉じられない。
3. R5b の後、ledger は `starting` で資源がない。S10 は `no_resource_intent` で止まり、`closePhaseBForTests` は `deletion_not_verified` で止まる。lease は EXECUTION のまま。

### 2.2 Failure Sequence（例: S7 の時点で lease が期限切れ）

1. Gate 1〜4 を通る。
2. ledger: `ready → starting`、RESOURCE_INTENT（`INTENT_RECORDED`）。
3. `requestLeaseStep(VM_CREATED)` が `lease_expired`（violation）で拒否し、lease は CLEANUP_ONLY になる。`cleanupTarget` は未設定。
4. S10: ledger は `starting → failed → cleaning`、DELETE_REQUESTED。
5. `requestLeaseStep(VM_DELETED)` が `no_cleanup_target` で拒否（lease の状態は変わらない）。
6. ledger: 資源が DELETE_REQUESTED のまま。lease: CLEANUP_ONLY のまま。S11 は `deletion_not_verified`。
7. production なら、registry の audit が閉じていない run として次の run を拒否する（fail closed）。ただし、拒否の理由が実際の状態（VM は作られていない）と合わない。

- この経路は、今の TEST の試験では作っていない（NOT_TESTED）。期限切れ、registry の sensor の失敗（`registrySense` → RECOVERY_REQUIRED）、`step_already_requested` は、どれも R6 で起こりうる（VERIFIED BY SOURCE: `requestLeaseStep`）。

### 2.3 案の比較

| 観点 | A. 拒否の経路を統合して縮める | B. ledger と lease の順序を変える | C. A + B（推奨） |
| --- | --- | --- | --- |
| lease が EXECUTION に残る問題 | 直る | 直らない（R2、R5 は残る） | 直る |
| ledger の intent と lease の cleanup target の食い違い（R6） | 直らない。縮めても ledger の intent は残り、S10 は `no_cleanup_target` | 直る。permit（cleanup target の記録）の後でだけ intent を書く | 直る |
| ledger の途中の失敗（R5b） | 縮めるだけでは run を閉じられない | 失敗の扱いは別に要る | ledger の書き込みの失敗は RECOVERY_REQUIRED（ledger を信用できない） |
| 既存の S10・Recovery への影響 | なし | S10 の前提（intent があれば cleanup target もある）が成り立つ | 同じ |
| 再試行 | 縮めれば不可 | permit は一度だけ（`step_already_requested`） | 不可 |
| 実装量 | 小 | 小（順序の入れ替え） | 小〜中 |

### 2.4 Recommended Fix（案 C）

S7 の順序を次のようにする（`createVmPhaseBForTests` だけ）。

1. R0、R1: 変更しない。**`driver_busy` は縮めない**（実行中の作成を止めないため。MG6 / RC1 の保証）。
2. R2 `not_published`: lease を CLEANUP_ONLY に縮める（`revokeLeaseExecution`）。effect はない。
3. R3〜R4: 変更しない（Gate 1 は自分で縮め、Gate 2〜4 は HD-0012 の `refuseVmCreation`）。
4. **R6 を R5 の前に移す。** Gate 1〜4 の後で S7 の permit を求める。これで `cleanupTarget` が記録される。拒否されたら lease の規則のとおりで、ledger には何も書かない。
5. R5（TRANSITION と RESOURCE_INTENT）:
   - 失敗したら、permit を FAILED で完了する（create の slot を使っていないので NOT_ISSUED）。
   - **ledger を信用できないので `markLeaseRecoveryRequired(lease, 'ledger_intent_refused')`** にする。
   - write-ahead の要件（effect の前に intent）は保たれる。permit は effect ではない。
6. R7 以降: 変更しない。

S10 の同じ形（F-64B-11、新規）は、HD-A で一緒に直すかを人間が選ぶ（OPEN）。

- `deleteVmPhaseBForTests` は ledger の `cleaning` と DELETE_REQUESTED を、S10 の permit より前に書く。permit の拒否（`no_cleanup_target`、`cleanup_target_mismatch`、`lease_recovery_required` ほか）の後、ledger は DELETE_REQUESTED のまま残る。
- `starting → failed` の後で `failed → cleaning` だけが失敗すると、次の呼び出しは `toCleaning` の条件（`starting` か `cleaning`）を満たさず、止まる。
- 推奨は、S10 も「permit → ledger → effect」にし、ledger の書き込みの失敗を RECOVERY_REQUIRED にすること。

effect のない run の閉じ方（F-64B-12、新規）も、HD-A で一緒に入れるかを人間が選ぶ（OPEN）。

- S7 の permit の前で止まった run（S3〜S6 の失敗、R2〜R6）は、ledger に資源がない。そのため S10 は `no_resource_intent`、S11 は `deletion_not_verified` になり、run が CLOSED にならない。WP6-4B1 からある形（VERIFIED BY SOURCE: `deleteVmPhaseBForTests`、`closePhaseBForTests`）。
- lease の側は、`cleanupTarget` がなければ S11 に VM_DELETED の receipt を要らない（VERIFIED BY SOURCE: `requestLeaseStep` の `RUN_CLOSED`）。
- 推奨は、資源がなく create の slot も使っていない run に限り、ledger の `ready|materializing → cancelling → cancelled → cleaning → cleaned` で S11 を閉じる経路を足すこと。遷移は `src/state-machine.ts` の `ALLOWED_TRANSITIONS` で許されている。cause の値は `src/ledger.ts` の `TRANSITION_CAUSES` に `CANCEL_REQUESTED`、`CANCEL_DONE`、`CLEANUP_START`、`CLEANUP_VERIFIED` がある（VERIFIED BY SOURCE）。`checkAppend` がこれらの遷移と cause の組を受けるかは、実装の前に試験で確かめる（NOT_TESTED）。

### 2.5 State Transition（S7、推奨後）

```mermaid
stateDiagram-v2
  [*] --> G: S7 呼び出し
  G --> REFUSED_NOEFFECT: R2 / Gate 1〜4 の拒否（UNCONFIRMED なし）
  G --> REFUSED_UNSURE: Gate 2〜4 の拒否（UNCONFIRMED あり / 観測が読めない）
  G --> P: Gate 1〜4 を通る
  P --> LEASE_RULE: S7 の permit の拒否（ledger は変えない）
  P --> L: permit（cleanupTarget を記録）
  L --> LEDGER_FAIL: TRANSITION / RESOURCE_INTENT の失敗
  L --> E: intent を記録 → bindCreatePermit → create
  REFUSED_NOEFFECT --> CLEANUP_ONLY
  REFUSED_UNSURE --> RECOVERY_REQUIRED
  LEDGER_FAIL --> RECOVERY_REQUIRED: permit は FAILED（NOT_ISSUED）
  LEASE_RULE --> CLEANUP_ONLY: 違反（期限切れ、順序）
  LEASE_RULE --> RECOVERY_REQUIRED: registry の sensor の失敗
```

### 2.6 Required Tests（`test/stage2b-phase-b-driver.test.ts`、NOT_TESTED）

| Test | 入力 | 期待 |
| --- | --- | --- |
| T-F9-1 | S6 の前に S7 を呼ぶ（`not_published`） | CLEANUP_ONLY、create なし、同じ lease の再試行は拒否 |
| T-F9-2 | ledger の store が `"to":"starting"` の TRANSITION を拒否 | `ledger_intent_refused`、RECOVERY_REQUIRED、S7 の permit は FAILED（lease の creation は NOT_ISSUED）、create なし |
| T-F9-3 | ledger の store が RESOURCE_INTENT を拒否（TRANSITION は書ける） | 同上。ledger は `starting` で資源なし |
| T-F9-4 | S7 の時点で lease の期限を過ぎる（clock を進める） | permit の拒否（`lease_expired`）、ledger は `ready` のまま（intent なし）、CLEANUP_ONLY、create なし |
| T-F9-5 | T-F9-4 の後の S10 と S11 | F-64B-12 を入れる場合: S11 で CLOSED。入れない場合: 今と同じく閉じられないことを記録 |
| T-F9-6 | 実行中の S7 と同時の S7 / S10（`driver_busy`） | 縮めない（MG6 / RC1 と同じ） |
| T-F9-7（F-64B-11 を入れる場合） | S10 の permit の拒否 | ledger に DELETE_REQUESTED を書かない |
| T-F9-8（static） | create の本文で、permit の要求が TRANSITION と RESOURCE_INTENT より前、`await backend.createTrialVm(` より前 | 文字列の順序 |
| 既存 | positive、S7-1〜S7-4、S10-1〜S10-11、UL1〜UL3、T-F7-1〜T-F7-5、T-G* | 変わらない |

### 2.7 Mutation Plan（NOT_TESTED）

| ID | 種類 | 変更 | 期待 |
| --- | --- | --- | --- |
| M-F9-1 | 単独 | R2 で縮めない | T-F9-1 が検出（動的） |
| M-F9-2 | 単独 | ledger の失敗を CLEANUP_ONLY にする | T-F9-2・T-F9-3 が検出 |
| M-F9-3 | 単独 | permit を ledger の後に戻す（元の順序） | T-F9-4（ledger に intent が残る）と T-F9-8 が検出 |
| M-F9-4 | 単独 | ledger の失敗で permit を完了しない | T-F9-2（permit が残り、S11 が `permits_outstanding`） |
| M-F9-5 | 単独 | `driver_busy` でも縮める | T-F9-6、MG6 が検出 |
| M-F9-6（F-64B-12） | 単独 | effect のない close の条件から「create の slot を使っていない」を外す | 創られた VM のある run を閉じる試験（S7-3 / UL1 の形）が検出 |
| HD-0012 の 37 件 | 再実行 | pattern を新しい順序に合わせる | HD-0012 と同じ判定、または差の理由を記録 |

判定の基準は HD-0010 と HD-0012 と同じ。対象の gate に届いたことを確かめ、等価は制御の流れで示し、毎回 SHA-256 で復元を確かめる。

### 2.8 Acceptance Criteria

1. R2・R5・R6 の後で lease が EXECUTION に残らない。`driver_busy` は縮めない。
2. ledger に RESOURCE_INTENT があるなら、lease に `cleanupTarget` があり、S7 の permit が出ている。
3. ledger の書き込みの失敗は RECOVERY_REQUIRED。permit は FAILED で完了している。
4. 既存の Stage 2B と boundary の test、回帰の 7 command がすべて PASS（終了コードを記録）。
5. Source の変更は driver だけ。Test の変更は driver の test だけ。新しい export、authority、Policy の変更なし。boundary の R-D2 の目印は保つ。

### 2.9 Compatibility Risk

- 順序を変えると、S7 の permit の発行と TRANSITION の書き込みの時刻の順が入れ替わる。TEST の ledger の内容に依る試験（S7-1 の `refusingStore` など）の期待値の見直しが要るかもしれない（NOT_TESTED）。
- B2 の controller の write-ahead の順序（intent が create より前）は変えない。backend の `createTrialVm` は `INTENT_RECORDED` と最後の記録が RESOURCE_INTENT であることを要る（VERIFIED BY SOURCE: `src/lima-backend.ts` の `createTrialVm`）。permit の後で intent を書いても、この条件は満たされる。

## 3. A. Production Readiness Decision Matrix

| 項目 | Current Status | Proposed Decision | Alternatives | Rationale | Source Evidence | Residual Risk | Dependencies | Human Approval |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **F-64B-9** | P2（HD-0013）。TEST の driver | §2 の案 C | A のみ、B のみ | ledger と lease の食い違いを直すには順序の変更が要る | VERIFIED BY SOURCE: `createVmPhaseBForTests`、`requestLeaseStep` | NOT_TESTED | なし | HD-A |
| **F-64B-11**（新規） | S10 の ledger が permit より前 | S10 も permit → ledger | 今のまま（P2 で記録） | F-64B-9 と同じ形 | VERIFIED BY SOURCE: `deleteVmPhaseBForTests` | NOT_TESTED | F-64B-9 | HD-A（任意の項目） |
| **F-64B-12**（新規） | effect のない run を閉じられない | `cancelled → cleaning → cleaned` の close | 人間の回収に任せる | production では、毎回の早い失敗で operator の回収が要る | VERIFIED BY SOURCE: `closePhaseBForTests`、`ALLOWED_TRANSITIONS` | 遷移と cause の組の受理（`checkAppend`、NOT_TESTED） | F-64B-9 | HD-A（任意の項目） |
| **HDR-33-P**（production lease） | 未承認（HD-0004）。`PRODUCTION_LEASES` は書かれない | 発行は `beginRuntimeValidationRun` の production の分岐から、§5.2 の条件がすべて揃うときだけ。lease の record に grant の期限と registry の brand を持たせる | (b) 実行を別 process に分ける（WP6-2 §6.4 の (b)） | 既存の entry → lease の形を保つ。別 process は launcher（WP6-9）との設計が大きい | VERIFIED BY SOURCE: `runtime-validation-entry.ts` の `beginRuntimeValidationRun`（`production_lease_not_implemented`）、`runtime-validation-lease.ts` の `PRODUCTION_LEASES` | N-P1-12（同じ process の任意の code）は残る。OPEN | HDR-35、WP6-5R、HDR-07 | HD-B |
| **HDR-35**（期限） | grant の bindings に `notAfterEpochMs` がない。lease の期限は `clock + runBudgetMs` | grant の bindings に署名済みの `notAfterEpochMs` を記録し、lease の期限を `min(notAfter − 不確かさ, clock + runBudgetMs)` にする | 期限を run の予算だけにする（今） | 署名された有効期間を超えて実行しない | VERIFIED BY SOURCE: `authorizeRuntimeValidationCore`（`validity_window_outside_clock_bounds` は発行のときだけ）、`RuntimeValidationGrantBindings`（期限なし）、`issueTestRuntimeValidationLease`（`deadlineEpochMs`） | host の clock の信頼（HP-03、durable な high-water mark）に依る | なし | HD-B（`runtime-validation-authorization.ts` の変更） |
| **WP6-5R / HDR-22・HDR-28**（registry） | `NonceConsumptionRecord` は duck-typed。`PrivateRunRegistry.open` は test root だけ（`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false`） | production の registry は、module の中の brand（WeakSet）で、`openForRuntimeValidation` だけが作る。`authorizeRuntimeValidation` の production の経路はこの brand を要る。registry の anchor（CLOCK_INITIALIZED の digest）は署名の payload にある | `instanceof PrivateRunRegistry`（N-P1-11 で不十分） | duck-typed の record は、任意の object が nonce の消費を偽れる | VERIFIED BY SOURCE: `runtime-validation-authorization.ts`（`ctx.record.beginRun`、`registryAnchor: state.anchor`）、`run-registry.ts`（`static open`、test root の検査） | 同じ user による registry と head の協調した書き換え（run-registry の Limits、NOT_PROVEN） | HDR-36（constructor の閉じ込め）の範囲の確認 | HD-B |
| **N-P1-11** | `instanceof PrivateRunRegistry` は authority の根にならない | brand（上） | — | — | VERIFIED BY SOURCE: `run-registry.ts` | — | WP6-5R | HD-B |
| **N-P1-12** | 同じ process の任意の code は leaf の発行関数を呼べる（HD-0004 で受容） | production でも受容し、launcher の process を Kiro の process と分ける（実行は人間の Terminal だけ、Policy） | 実行を別 process に分ける | Policy の `human_terminal_runtime_validation_one_vm` が「Kiro は実行しない」を定める | VERIFIED BY SOURCE: `prep-policy.json`（例外の範囲） | 同じ process の悪意のある code は防げない（**NOT_PROVEN**、受容が要る） | WP6-9 | HD-B（受容の明記） |
| **HDR-02 案 A** | 未決（4A・4B1 は案 B） | Policy の `runtime_validation_gate_wiring` の文言に、RV 専用の authority を明記する（§6.1） | 案 B を続け、production の実装をしない | `fromRunLease` は B2 と共有する module に新しい構築の経路を足す | VERIFIED BY SOURCE: `prep-policy.json` の例外の範囲、`async-process-transport.ts` | Policy の文言の解釈 | なし | HD-B（Policy の決定。人間だけが Policy を変える） |
| **HDR-03** | `real_os_primitive_release` は例外なしの Denied | RV の run の中だけの例外（§6.2） | Denied のまま（production は実装できない） | OS の process の binding を adapter として承認するのに要る | VERIFIED BY SOURCE: `prep-policy.json`、`os-process-binding.ts`（source だけ） | libuv・OS の振る舞い（NOT_PROVEN） | HDR-02 案 A | HD-B |
| **HDR-07**（Lima の pin） | 未決。VERIFIER の host binding は pin がないので出ない | Lima 2.2.1 の binary の SHA-256 と、`version`・`list --json` の出力の形を pin する | pin なし（production の admission ができない） | production の admission は VERIFIER の host binding を要る | VERIFIED BY SOURCE: `runtime-validation-readiness.ts`（VERIFIER の binding の条件）、`runtime-validation-entry.ts`（production は `host_binding_absent` を拒否） | Lima の状態の完全さ（NOT_PROVEN） | なし | HD-B（pin の値は人間が取得） |
| **N-B7** | TEST は gate の観測で補う | §4.3 | backend を変える（B2 の module） | backend の `unconfirmedProcesses` は `instanceof AsyncRealLimaTransport` のときだけ数える | VERIFIED BY SOURCE: `lima-backend.ts`（`AsyncLimaBackend` の constructor） | — | HDR-02 案 A | HD-C |
| **N-B8** | TEST は fake の結果の分類 | §4.4 | — | — | VERIFIED BY SOURCE: `async-process-transport.ts`（`classifyAsyncReport`、`PROCESS_OWNERSHIP_UNCONFIRMED_REASONS`） | OS の意味（NOT_PROVEN） | HDR-03 | HD-C |
| **N-B9** | TEST は fake の `list` | §4.5 | — | — | VERIFIED BY SOURCE: `lima-backend.ts`（`#list`、`deleteTrialVm` の `vm_still_listed`） | Lima の状態（NOT_PROVEN） | HDR-07 | HD-C |
| **W-2** | `fromRunLease` は B2 と共有する file の変更 | §4.2 の影響を HD-B に明記して承認を得る | — | — | 同上 | — | HDR-02 案 A | HD-B |
| **W-3** | `limactl create` が group の外に作業を残さないことは未確認 | 実測の項目にする（HD-E の受入れ条件） | — | — | — | **NOT_PROVEN** | 実行 | HD-E |
| **W-4** | TEST と production の driver の共通化 | 共通化しない。同じ規則を 2 つの driver に置き、boundary の静的な検査で順序の一致を固定する | gate の列を共有の module にする | 共有の module は TEST の object を production の経路に入れる口になりうる | — | 2 つの driver の規則がずれる危険（静的な検査で検出） | — | HD-C |
| **Gate 2 の production 専用の規則** | 他に確かめる層がない（HD-0010 の M-G2-all） | production の driver で Gate 2 を必須にし、`backend_not_real_transport` の条件を RV の authority の値で満たすように entry を合わせる（§4.2） | — | — | VERIFIED BY SOURCE: `checkVmCreationBinding` | — | §4.2 | HD-C |
| **F-64B-10** | 情報 | 変更なし | — | — | — | — | — | — |

## 4. C. WP6-4B2-β Architecture

### 4.1 Authority Chain（production、提案）

```mermaid
flowchart TD
  H[人間の署名された一回限りの Human Authorization<br/>TRUSTED_OPERATION_KEYS（WP6-10 で登録）] --> AZ[authorizeRuntimeValidation<br/>brand 済み registry で nonce を durable に消費<br/>registry の anchor を署名で照合]
  AZ --> G[grant（ISSUED → CLAIMED）<br/>bindings: expected, anchor, clock, notAfter（HDR-35）]
  RD[readiness: VERIFIER の evidence と host binding<br/>（HDR-07 の pin の後）] --> AD
  G --> AD[admitRuntimeValidation（本物の private root の検査）<br/>PRODUCTION_ADMITTED]
  AD --> L[production lease（HDR-33-P）<br/>一度だけ、grant・registry・host binding に結ぶ]
  L --> P[permit（S3〜S7、S10、S11）<br/>slot は command ごと]
  P --> T[RV production transport（§4.2）<br/>承認済み adapter（HDR-03）の上で command の直前に slot を消費]
  P --> W[APPROVED writer（openRuntimeValidationConfigWriter）<br/>production lease に束縛]
  T --> B[AsyncLimaBackend（変更なし）]
  W --> B
  B --> S[supervisor と ownership journal（変更なし）]
```

- 根は人間の署名。各段は、module の private な brand（WeakSet か private field）と一度だけの消費で次の段に結ぶ。`instanceof` も静的な呼び出し元の固定も、authority の根として使わない。
- **Replay の防止:** nonce は registry に durable に消費される（`beginRun` と `consumedNonces`）。grant は process ごとに一度だけ claim でき、admission は一度だけ lease を出す（`LEASED_ADMISSIONS`）。permit は一度だけ要求できる（`step_already_requested`）。
- **期限:** 鍵の有効期限、grant の `notAfter`（HDR-35）、lease の期限（両者の短い方）、permit の要求ごとの時刻の検査（既存の `lease_expired`）。
- **Crash の後:** registry の audit が、閉じていない run と未解決の所有権を見つけ、次の run を拒否する（既存）。lease・permit・grant は memory にしかないので、crash の後は失効する。実行の続きはできない。回収は人間（既存の方針）。
- **同じ process の中の混同:** TEST と production の集合は排他（`TEST_LEASES` / `PRODUCTION_LEASES`、`APPROVED_RUNTIME_VALIDATION_WRITERS`、transport の private な authority）。production の object を作る関数は `src/testing/` から import できない（boundary）。同じ process の任意の code に対する完全な防御はない（N-P1-12、受容）。
- **Persistent Evidence:** registry と ledger と ownership journal は SHA-256 の chain（既存）。同じ user による協調した書き換えは防げない（NOT_PROVEN、既存の Limits）。

### 4.2 RV Production Transport と B2 の Authority Boundary（W-2）

- 必要な理由（N-B7）: backend の未回収の process の検査は、`t instanceof AsyncRealLimaTransport ? t.unconfirmedProcesses : 0`（VERIFIED BY SOURCE: `src/lima-backend.ts` の `AsyncLimaBackend`）。backend の前に wrapper を置くと 0 になる。
  - `AsyncRealLimaTransport` の constructor は private で、module の token で守られている。そのため subclass も別の module での構築もできない。
  - したがって、production の transport は `async-process-transport.ts` の中の第 3 の factory（`fromRunLease`）になる。
- 提案する形（OPEN、HD-B と HD-C で決める）:
  - `#authority` に第 3 の値 **`REAL_GATED_RV`** を足す。B2 の `REAL_GATED` と別にする。
  - `#executionPermitted` の RV の分岐の条件: RV の有効化の定数（新規、false。WP6-10 で true にする）、production lease が EXECUTION か CLEANUP_ONLY、承認された adapter（HDR-03）。
  - `run()` の最初の文で、command の操作に対応する permit の slot を lease から消費する。permit と command は 1 対 1 で、消費できなければ、process を起こさずに `EXECUTION_NOT_AUTHORIZED` を返す。
  - lease の module への依存は、注入した消費の関数ではなく、lease の module の brand を確かめる経路にする（偽の消費の関数を渡されないため）。import の境界（R-L2: lease の importer）の変更が要る。
- B2 への影響:
  - `TransportAuthority` の型に値が 1 つ増える。boundary の R-D7 は、型が 3 つの値であることを固定しているので、test の変更が要る（HD-C の範囲に明記）。
  - `limaBackendProvenance` の `realTransport` は `authority === 'REAL_GATED'` のままにする。RV の transport では false になる。
  - そのため、Gate 2 の `backend_not_real_transport` は entry の側で `transportAuthority === 'REAL_GATED_RV'` も受けるように変える。`lima-backend.ts` は変えない。
  - B2 の `fromExecutionDecision`、`REAL_EXECUTION_ENABLED`、`TRUSTED_HUMAN_AUTHORIZATION_KEYS` は変えない。CANDIDATE_RUN と B2_SMOKE_1VM が拒否のままであることを試験する（Policy の例外の条件）。
- 代わりの案（不採用）: `REAL_GATED` をそのまま使う。B2 の orchestrator と readiness は `realTransport` を production の印として読むので、RV の transport が B2 の production の transport と区別できなくなる。

### 4.3 Component Responsibilities

| Component | 責務（production） | 変更 |
| --- | --- | --- |
| `runtime-validation-authorization.ts` | 署名、鍵、nonce、grant、期限（HDR-35）、brand 済み registry の要求 | HD-B / HD-C |
| `run-registry.ts`、`private-ledger-store.ts` | production の registry の open（WP6-5R）、durable な nonce と clock | HD-B / HD-C（Policy の例外 `private_data_root_configuration` の範囲） |
| `runtime-validation-readiness.ts` | VERIFIER の evidence と host binding（HDR-07） | pin の値だけ |
| `runtime-validation-entry.ts` | production の admission（既存）、production lease の入口、Gate 1・Gate 2 | HD-C |
| `runtime-validation-lease.ts` | production lease の発行、permit、slot（既存の規則を共有） | HD-C |
| `async-process-transport.ts` | `fromRunLease`、`REAL_GATED_RV`、command ごとの slot | HD-C（B2 と共有） |
| `transport-authority.ts`、`transport-authority-view.ts` | 型の値の追加と view | HD-C（B2 と共有） |
| `runtime-validation-os-adapter.ts`（新規） | `os-process-binding.ts` を import する唯一の module（R-A4） | HD-C（HDR-03 の後） |
| production の driver（新規） | TEST の driver と同じ順序（Gate 1〜4、permit → ledger → effect、§2 の規則） | HD-C |
| `runtime-validation-config-writer.ts` | APPROVED writer と production lease の束縛 | HD-C |
| `lima-backend.ts`、`async-process-supervisor.ts`、`ownership-journal.ts`、`os-process-binding.ts` | 変更しない | — |

### 4.4 Process Supervision（N-B8）

- PID だけに頼らない: 所有権は ownership journal の `session`、`recordId`、`attempt` で識別する。PID と PGID は診断用（VERIFIED BY SOURCE: `ownership-journal.ts`、`async-process-supervisor.ts` の header）。
- 観測の閉じた写像（production の driver の側で作る）:

| supervisor / transport の結果 | 観測 |
| --- | --- |
| 子の exit を観測し、reap を確認し、group が GONE、出力が完全、release 済みで、exit code 0 | EXITED_0 |
| 同じで exit code が 0 以外 | EXITED_NONZERO |
| `PROCESS_OWNERSHIP_UNCONFIRMED_REASONS`、TIMED_OUT、CANCELLED、出力の切り捨て、journal の失敗、`unresolvedOwnerships > 0` | UNCONFIRMED |
| 開始を要求していない | 観測なし |

- Timeout と Recovery: supervisor の期限で SIGTERM → SIGKILL（authority がある間だけ）→ 期限つきの reap → group の probe。確かめられなければ UNCONFIRMED と未解決の所有権（既存）。RECOVERY_REQUIRED の回収は人間（既存）。
- `delete` は取り消しのできない command として発行される（VERIFIED BY SOURCE: `lima-backend.ts` の `deleteTrialVm` の `this.#run('delete', { vmName }, false)`）。delete の途中の取り消しは起こらない。

### 4.5 VM の存在と不在（N-B9）

S10 の「不在」は、次のすべてで判定する。1 つでも欠ければ UNKNOWN（RECOVERY_REQUIRED）。

1. `list` が EXITED_0 で、出力が完全で、pin した形式（HDR-07）で parse できる。
2. その中に対象の VM 名がない。
3. Lima home の下の instance の directory がない（lstat の読み取りだけ）。
4. ownership journal に、この run の未解決の記録がない。

- Lima の状態が instance の directory だけにあることは **NOT_PROVEN**（HDR-07 の pin と実測で確かめる）。

### 4.6 Production Effect Boundary

| Command | Step | 理由 |
| --- | --- | --- |
| `limactl --version` | S4 | preflight（Lima の版の照合） |
| `limactl list --json` | S4、S7、S10 | 既存の VM の確認、不在の確認 |
| `limactl create` | S7 | VM の作成 |
| `limactl delete --force` | S10 | 削除 |

- `start`（S8）と guest の command（S9）は含めない。lease の計画の `VM_VERIFIED`（`start`、`list`）は production の driver では要求しない。boundary で、production の driver が `VM_VERIFIED` と `GUEST_DONE` を要求しないことを固定する。
- 構成の書き込み（S6）は process ではなく file の操作（APPROVED writer）。Policy の `production_vm_config_write` の例外の範囲。

### 4.7 State Machine（lease、production）

既存の lease の状態（EXECUTION → CLEANUP_ONLY / RECOVERY_REQUIRED → CLOSED）と遷移の規則を、そのまま使う。production 用の状態は足さない。

- S7 の推奨の順序は §2.5。
- S10 の SUCCEEDED の 4 条件（HD-0008 §2）の production の形は、前の設計書の §3.4 のとおり。

### 4.8 Trust Boundary

前の設計書の §2.5 のとおり。加える点は次のとおり。

- registry の brand は、process の中の偽の record を防ぐ。file system の同じ user による書き換えは防げない。
- 有効化の定数（RV の有効化、`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`）は source の定数で、変更は review と Policy の対象。

### 4.9 Dependency Graph

```mermaid
flowchart LR
  HDA[HD-A: F-64B-9 TEST-only] --> HDC
  HDB[HD-B: Policy / Architecture<br/>HDR-02 案A, HDR-03, HDR-33-P,<br/>HDR-35, WP6-5R, HDR-07, N-P1-12 受容] --> HDC[HD-C: WP6-4B2-β 実装<br/>到達できない code]
  HDC --> HDD[HD-D: 有効化 WP6-10<br/>鍵, 定数, adapter, pin]
  HDD --> HDE[HD-E: 人間による実行 1 回]
  P07[Lima の pin の値<br/>人間が取得] --> HDB
```

## 5. D. Implementation Plan

### 5.1 Work Packages

独立した安全の境界ごとに分けた。

| WP | Scope | Source | Test | Verification | Acceptance Criteria | Dependencies | Stop Conditions |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **β0** F-64B-9（TEST-only） | §2（F-64B-11 と F-64B-12 は HD-A の選択） | `src/runtime-validation-phase-b-driver.ts` | `test/stage2b-phase-b-driver.test.ts` | §2.6、§2.7、回帰 | §2.8 | なし | 範囲外の file の変更が要る。cause の値が足りず `ledger.ts` の変更が要る（F-64B-12） |
| **β1** Authority Chain（到達できない） | production の registry の brand と open、grant の期限、production lease の発行、APPROVED writer の束縛、production の admission → lease | `runtime-validation-authorization.ts`、`run-registry.ts`、`private-ledger-store.ts`（定数は変えない）、`runtime-validation-entry.ts`、`runtime-validation-lease.ts`、`runtime-validation-config-writer.ts` | 新しい test の file、`boundary.test.ts` | 鍵が空・定数が false の今の状態で、production の object が 1 つも作れないこと（static + synthetic）。TEST と production の混同、二重の消費、期限、registry の偽造 | どの production の経路も今は拒否。B2_SMOKE_1VM と CANDIDATE_RUN は拒否のまま | HD-B | Policy の文言が足りない、pin 済みの test に触れる必要がある |
| **β2** RV Production Transport と Supervision（到達できない） | `fromRunLease`、`REAL_GATED_RV`、command ごとの slot、OS adapter の module、観測の写像、不在の 2 つの情報源、production の driver | `async-process-transport.ts`、`transport-authority.ts`、`transport-authority-view.ts`、`runtime-validation-os-adapter.ts`（新規）、production の driver（新規）、`lima-host-checks.ts`（読み取りの検査） | 新しい test の file、`boundary.test.ts`（R-D7 ほかの更新） | fake の adapter（REAL_WITH_TEST_ADAPTER）の上の Integration、failure injection、timeout、UNCONFIRMED、N-B7（backend が未回収を数える） | 承認された adapter がない今の状態で `fromRunLease` が必ず拒否する。`lima-backend.ts` は変えない。TEST と production の driver の gate の順序が static に一致 | β1、HD-B（HDR-02 案 A、HDR-03） | B2 の module に、承認の範囲を超える変更が要る |
| 範囲外 | 有効化（鍵の登録、定数、adapter の承認、pin の値） | — | — | — | — | WP6-10（HD-D） | — |
| 範囲外 | 人間による実行 | — | — | — | — | HD-E | — |

- β1 と β2 を分けた理由: β1 は authority の鎖（誰がいつ一度だけ実行してよいか）で、β2 は effect の発行（何をどう発行し、観測するか）。どちらも安全の境界として独立していて、片方の誤りが他方の検査で隠れないようにした。
- β1 と β2 は同じ HD-C で承認してよい。実装と監査は別の commit の組にする。

### 5.2 production lease の発行条件（HDR-33-P の案）

1. admission が `PRODUCTION_ADMITTED` にあり、まだ lease を出していない。
2. admission に VERIFIER の host binding がある（HDR-07 の後）。
3. grant が `TRUSTED_OPERATION_KEYS` の鍵で検証済みで、**brand 済みの production の registry** で nonce を消費済み（CLAIMED）。lease の run・nonce と同じこと。
4. registry の anchor が、署名された payload の `registryAnchor` と一致する（既存の照合を production の registry でも行う）。
5. 期限: grant の `notAfter`（HDR-35）と run の予算の短い方。
6. 呼び出し元: entry の production の分岐からだけ（静的な boundary）。launcher の process は人間の Terminal から始まる（Policy、WP6-9）。

## 6. Policy / Lima の前提（Policy は変更しない）

### 6.1 HDR-02 案 A の Policy の変更文案（案）

`runtime_validation_gate_wiring` の `exceptionScope` の文言を、次のように明確にする案。

> Only wiring the existing B2 gates, OS adapter and capability for the RUNTIME_VALIDATION_1VM operation under packages/runner-controller, **including one runtime-validation-specific transport authority (REAL_GATED_RV) that is constructed only from an EXECUTION production run lease derived from a consumed RUNTIME_VALIDATION_1VM authorization, consumes the lease's effect slot inside the transport before every command, and leaves the B2 gates, REAL_EXECUTION_ENABLED, B2 constants and TRUSTED_HUMAN_AUTHORIZATION_KEYS unchanged**, with tests that the CANDIDATE_RUN entry, CANDIDATE_RUN in CANDIDATE_OPERATIONS_ENABLED and the B2_SMOKE_1VM operation stay refused.

- Denied-by-default は維持する（例外の範囲を明確にするだけで、denied の項目は増減しない）。

### 6.2 HDR-03 の Policy の変更文案（案）

`real_os_primitive_release` に、次の例外を加える案。

> exceptionAllowed: `runtime_validation_gate_wiring`. exceptionScope: Only registering the isolated OS process binding (src/os-process-binding.ts) as the single approved process adapter, through src/runtime-validation-os-adapter.ts only, inside the RUNTIME_VALIDATION_1VM run started by a human in a macOS Terminal; never exported from the package entry, never reachable from CANDIDATE_RUN or B2_SMOKE_1VM, and never enabled without the WP6-10 human decision.

### 6.3 HDR-07 の Lima の pin の要件

- Lima 2.2.1 の `limactl` の binary の SHA-256（人間が公式の配布物から取得し、署名か公開の checksum で確かめる）。
- `limactl --version` の出力の 1 行（既存の `LIMA_VERSION_LINE`）。
- `limactl list --json` の出力の形（parse の規則）。
- instance の directory の配置（`<LIMA_HOME>/<name>`）。**NOT_PROVEN**。実測で確かめる。

### 6.4 Production Adapter の承認の条件

- 承認できる adapter は `os-process-binding.ts` の binding だけで、`runtime-validation-os-adapter.ts` からだけ。
- supervisor（durable な ownership journal が attach 済み）の下でだけ使う（`ownershipJournalDurable`）。
- 承認（`APPROVED_PROCESS_ADAPTERS` への追加）は WP6-10（HD-D）。β2 は承認の code を書かず、承認の集合が空のときに拒否されることを試験する。

### 6.5 WP6-10 との責務の分離

| 項目 | WP6-4B2-β（HD-C） | WP6-10（HD-D） |
| --- | --- | --- |
| 鍵 | 書かない | `TRUSTED_OPERATION_KEYS` に公開鍵を登録（Policy の `trusted_public_key_registration`） |
| 定数 | false のまま | RV の有効化、`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED` |
| adapter | 承認しない | `APPROVED_PROCESS_ADAPTERS` に追加 |
| pin | 値を入れない（形式だけ） | Lima の pin の値 |

## 7. Verification / Evidence Plan

| 区分 | 何を示すか | 何を示せないか |
| --- | --- | --- |
| Static（boundary、文字列、import graph、flag、export） | 呼び出し元、順序、到達できないこと、TEST と production の分離、2 つの driver の順序の一致 | 制御の流れ、実行時の値 |
| Synthetic（fake、一時 directory） | 状態遷移、拒否、ledger と lease の整合（§2）、authority の鎖の各段の拒否 | 本物の OS・Lima・file system |
| Integration（fake の adapter の上の本物の transport の class） | transport・supervisor・journal・backend の結合、N-B7（`unconfirmedProcesses` が backend に見える）、slot と command の 1 対 1 | 本物の process |
| Production Evidence（人間の Terminal、HD-E） | 1 回の実測（exit・reap・Lima の出力・不在） | 一般化。Kiro は実行も Evidence の生成もしない |

| 種類 | 計画 |
| --- | --- |
| Positive / Negative | β0: §2.6。β1: 鎖の各段の欠落、偽造（copy、Proxy、Object.create、duck-typed の record）、二重の消費、期限、別の run。β2: 承認のない adapter、定数が false、lease が CLEANUP_ONLY のときの create の拒否、slot の不一致 |
| Mutation | 単独と複合を分け、到達の確認を添え、等価は制御の流れから示す（HD-0010、HD-0012 の基準） |
| Failure Injection | adapter の throw、開始の不確定、journal の失敗、出力の切り捨て、`list` の parse の失敗、ledger の書き込みの失敗 |
| Timeout / Unknown | 開始・exit・reap の期限。UNCONFIRMED が S10 を閉じさせないこと |
| Recovery | RECOVERY_REQUIRED の run の後で、次の run が始まらないこと。回収の API がないこと |
| Evidence Integrity | production の record からだけ Evidence を作る。TEST の結果の拒否。chain の検証 |
| Rollback / Cleanup | cleanup の target は lease の S7 の target だけ。S10 の 4 条件 |

## 8. E. Human Decision Drafts（すべて DRAFT — NOT APPROVED）

5 つに分け、1 つの包括的な承認に混ぜない。番号は案で、記録の時点で人間が決める。

### HD-A（案）— F-64B-9 の TEST-only 補正

```
Decision-Id: HD-0014 (proposed)
Decision-Status: DRAFT — NOT APPROVED
Scope: F-64B-9 TEST-only correction (WP6-4B2-β0)
Baseline-Commit: (the commit of this design document)
Implementation-Authorized: (YES / NO — human)
Execution-Authorized: NO
- 承認する設計: stage2b-wp6-4b2-beta-readiness-design.md §2 の案 C。
- 選択（人間）: F-64B-11（S10 の順序）を含める / 含めない。F-64B-12（effect のない run の close）を含める / 含めない。
- Source: packages/runner-controller/src/runtime-validation-phase-b-driver.ts だけ。
- Test: packages/runner-controller/test/stage2b-phase-b-driver.test.ts だけ。
- 受入れ条件: §2.8。Mutation: §2.7。回帰の 7 command。
- 停止の条件: 範囲外の file（例: ledger.ts の cause の追加）が要る。
- 禁止: production の authority、Policy、pin 済みの test、boundary.test.ts、B2 の code の変更、実行。
- GO / NO-GO の推奨: GO。
```

### HD-B（案）— Production Authority の Policy と Architecture の決定

```
Decision-Id: HD-0015 (proposed)
Decision-Status: DRAFT — NOT APPROVED
Scope: WP6-4B2-β Policy and architecture decisions (no implementation)
Implementation-Authorized: NO
Execution-Authorized: NO
人間は項目ごとに承認 / 却下を記す。
1. HDR-02 案 A: Policy の runtime_validation_gate_wiring の文言（§6.1 の案、または人間の文言）。Policy の変更は人間が行う。
2. HDR-03: real_os_primitive_release の例外（§6.2 の案、または人間の文言）。
3. HDR-33-P: production lease の発行条件（§5.2）。
4. HDR-35: grant の notAfter と lease の期限（§3）。
5. WP6-5R / HDR-22 / HDR-28: production の registry の brand と open（§3）。
6. HDR-07: Lima の pin の要件（§6.3）と、値の取得の手順（人間）。
7. REAL_GATED_RV の別の authority の値と、B2 と共有する module（async-process-transport.ts、transport-authority*.ts）の変更の可否（§4.2、W-2）。
8. N-P1-12 の受容（同じ process の任意の code に対する完全な防御はない）。
9. W-4: TEST と production の driver を共通化しない方針。
- GO / NO-GO の推奨: 項目 1〜9 の判断のための review として GO。実装は含まない。
```

### HD-C（案）— WP6-4B2-β の実装（到達できない code）

```
Decision-Id: HD-0016 (proposed)
Decision-Status: DRAFT — NOT APPROVED
Scope: WP6-4B2-β1 and β2 implementation, production authority unreachable
Precondition: HD-A の完了、HD-B の 1〜9 の承認、Policy の変更（人間）の記録
Implementation-Authorized: (YES / NO — human)
Execution-Authorized: NO
- Source / Test: §5.1 の β1 と β2 の file だけ（boundary.test.ts の更新を含む。pin 済みの test は変えない）。
- 承認する操作: 到達できない code の実装、fake の adapter での synthetic と integration の試験、mutation。
- 禁止: 鍵の登録、定数の変更（RV の有効化、PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED、REAL_EXECUTION_ENABLED）、adapter の承認、Lima の pin の値、実行、production private root への access。
- 受入れ条件: §5.1。今の状態で production の object が 1 つも作れないこと（static + synthetic）。B2_SMOKE_1VM と CANDIDATE_RUN が拒否のまま。lima-backend.ts を変えない。
- 停止の条件: B2 の module に、HD-B の 7 を超える変更が要る。Policy の文言の外の変更が要る。
- GO / NO-GO の推奨: HD-B の後に判断。今は NO-GO。
```

### HD-D（案）— Production Authority の有効化（WP6-10）

```
Decision-Id: HD-0017 (proposed)
Decision-Status: DRAFT — NOT APPROVED
Scope: WP6-10 enablement (keys, constants, adapter approval, Lima pin values)
Precondition: HD-C の完了と独立監査
- 鍵の登録（人間が作った公開鍵だけ、有効 7 日以内、operations は RUNTIME_VALIDATION_1VM だけ）。
- 定数（RV の有効化、PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED）。
- APPROVED_PROCESS_ADAPTERS への os-process-binding の adapter の追加。
- Lima の pin の値。
- GO / NO-GO の推奨: NO-GO（前提が揃っていない）。
```

### HD-E（案）— Production Execution（人間による 1 回）

```
Decision-Id: HD-0018 (proposed)
Decision-Status: DRAFT — NOT APPROVED
Scope: one human-started RUNTIME_VALIDATION_1VM run in a macOS Terminal
Precondition: HD-D の完了と独立監査、readiness GO、Policy の human_terminal_runtime_validation_one_vm の条件
- Kiro は実行しない。Evidence は production の record からだけ作る。
- 受入れ条件に W-3（limactl create が group の外に作業を残さない）、N-B9（不在の 2 つの情報源の一致）の実測を含める。
- 停止の条件: RECOVERY_REQUIRED、未解決の所有権、readiness の NO_GO。
- GO / NO-GO の推奨: NO-GO（前提が揃っていない）。
```

## 9. 残存リスク

| 項目 | 区分 |
| --- | --- |
| 同じ process の任意の code に対する防御（N-P1-12） | NOT_PROVEN（受容が要る） |
| OS・libuv の exit・reap・signal の意味 | NOT_PROVEN |
| Lima の `list` の完全さと instance の directory（N-B9） | NOT_PROVEN |
| `limactl create` が group の外に作業を残さないこと（W-3） | NOT_PROVEN |
| fsync の durability（macOS） | NOT_PROVEN |
| 同じ user による registry・ledger・journal の協調した書き換え | 防げない（既存の Limits） |
| TOCTOU（O-1） | 防げない |
| `REAL_GATED_RV` の追加が B2 の検査に与える影響の網羅 | OPEN（HD-C の boundary で確かめる） |
| F-64B-9 の順序の変更が TEST の ledger の試験に与える影響 | NOT_TESTED |
| F-64B-12 の遷移と cause の組の受理（`checkAppend`） | NOT_TESTED |

## 10. GO / NO-GO の推奨

| 対象 | 推奨 |
| --- | --- |
| HD-A（F-64B-9 の TEST-only 補正） | **GO**（独立監査の後） |
| HD-B（Policy と Architecture の決定の review） | **GO**（決定のための review として。実装は含まない） |
| HD-C（WP6-4B2-β の実装） | **NO-GO**（HD-A の完了と HD-B の承認の後に判断） |
| HD-D（有効化）、HD-E（実行） | **NO-GO** |
