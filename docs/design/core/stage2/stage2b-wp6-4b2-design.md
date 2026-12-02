# Stage 2B WP6-4B2 設計準備（Production Authority・Process Supervision・Lease Safety）

- 状態: **設計だけ・未承認・未実装・未実行**。HD-0011 で設計準備への移行が認められた範囲の成果物。
- Implementation-Authorized: NO。Execution-Authorized: NO。
- 基準: HEAD `97a8030`（HD-0011 の記録。監査済みの実装 HEAD は `6814f39`）。Policy の SHA-256 `24366323…701755`。
- この文書のために、Source・Test・Policy は変更していない。Test と Mutation も実行していない。根拠は既存の Source・Test・Decision・Policy・設計書の読み取りだけ。
- 記号: **NOT_PROVEN**（合成の試験や読みでは証明できない）、**NOT_TESTED**（試験を設計したが未実行）、**OPEN**（Human の決定が要る）。

## 0. 結論の要約

1. WP6-4B2 の Production Authority は、**既存の承認だけでは実装できない**。少なくとも次の決定が先に要る。
   - HDR-02 案 A: RV 専用の REAL_GATED の authority を Policy で認める。Policy の文言の明確化か改訂で、Human だけが決められる。
   - HDR-03: `real_os_primitive_release` の例外。今は例外がなく Denied。
   - HDR-33-P: production lease の発行方式。HD-0004 は承認しなかった。
   - HDR-35: grant の `notAfterEpochMs`。
   - WP6-5R: registry の authority（HDR-22、HDR-28）。
2. 推奨は、WP6-4B2 を **2 つの実装 gate** に分けること。
   - **4B2-α:** TEST-only の Lease Safety（F-64B-7）と観測の model。新しい authority なし。今の Policy で実装でき、HD-0012 の対象にできる。
   - **4B2-β:** production の authority の chain と RV の production transport。コードは書いても到達できない形にする。上の決定の後でだけ判断する。
3. Production の有効化（flag、key の登録、adapter の承認、Lima の pin）と、Human が Terminal から行う実行は、WP6-4B2 に含めない（WP6-10 と、人間による実行）。
4. F-64B-7 は **案 B**（拒否の種類で CLEANUP_ONLY と RECOVERY_REQUIRED を分ける）を推奨する。今の Gate 2〜4 の拒否はどれも effect の前なので、実際の動作は案 A と同じになる。
5. N-B7・N-B8・N-B9 は、production では次の方針にする。合成の試験では閉じられない部分が残るので、OPEN / NOT_PROVEN のまま実測に送る。
   - N-B7: permit の検査を、本物の transport の中に置く。wrapper を backend の前に置かない。
   - N-B8: 観測を supervisor の所有権の記録から作る。
   - N-B9: VM の不在を、2 つの独立した情報源で確かめる。

## 1. 既存の Decision と Policy との照合

### 1.1 Policy（読み取りで確認した例外）

| Denied の項目 | 例外 | 例外の範囲（要旨） | WP6-4B2 との関係 |
| --- | --- | --- | --- |
| `real_execution_gate_enablement`、`approved_os_adapter_registration`、`production_capability_enablement`、`real_os_binding_execution_enablement`、`runner_integration_execution_constant_change` | `runtime_validation_gate_wiring` | 「既存の B2 の gate、OS の adapter、capability を RUNTIME_VALIDATION_1VM のために配線すること」。CANDIDATE_RUN と B2_SMOKE_1VM が拒否のままであることを試験する | RV 専用の authority を新しく作ることを明記していない（WP6-0 の C2: 「Allowed とは言えない」）→ **HDR-02 案 A** |
| `real_os_primitive_release` | **なし** | — | **HDR-03** |
| `child_process_spawn`、`lima_invocation`、`real_lima_transport_execution`、`vm_lifecycle_execution`、`os_process_binding_execution`、`actual_process_signal_delivery`、`production_ownership_journal_write`、`production_vm_config_write` ほか | `human_terminal_runtime_validation_one_vm` | 人間が macOS の Terminal から、署名された一回限りの Human Authorization（durable registry で消費）で始める。Lima 2.2.1 の vz VM を 1 つ、readiness が GO の後だけ。**Kiro は実行しない** | 実行は WP6-4B2 の外。WP6-4B2 の code はこの条件を満たす経路だけを作る |
| `trusted_human_key_enablement` | `trusted_public_key_registration` | 人間が作った Ed25519 の公開鍵（`hd-stage2b-runtime-validation-1`、有効 7 日以内）を `TRUSTED_OPERATION_KEYS` に加えること。秘密鍵は repository・workspace・Kiro に置かない | 有効化（WP6-10）。WP6-4B2 では加えない |
| `production_private_ledger_write` | `private_data_root_configuration` | run の ledger と private run registry だけ | production の lease・journal・ledger の書き込み先 |

### 1.2 未決の項目の整理（§3.4 の要求）

| 項目 | 現在の Decision | 実装済み | 未実装 | Production での危険 | 推奨対策 | 必要な Human Decision |
| --- | --- | --- | --- | --- | --- | --- |
| HDR-02 案 A | WP6-4A・WP6-4B1 は **案 B**（Policy を変えない、RV 専用の production authority を作らない。HD-0006、HD-0007、HD-0008）。案 A は**未決**。過去の案 B の判断は再審査しない（B1 の範囲で有効） | TEST の RV gate（`RvLimaTransport`、TEST_DOUBLE の inner だけ） | RV 専用の REAL_GATED の構築（`AsyncRealLimaTransport.fromRunLease`、WP6-0 の設計） | Policy の文言の外で authority を作ると、承認のない production effect になる | Policy の `runtime_validation_gate_wiring` の文言を明確にするか改訂して、「admission から作る RV 専用の authority で、B2 の gate・定数・鍵を変えないもの」を許す | **HDR-02 案 A**（Policy の決定。Kiro は Policy を変えない） |
| HDR-03 | 未決。`real_os_primitive_release` は例外なしの Denied | `os-process-binding.ts`（source だけ。どの src も import しない）、supervisor、ownership journal | approved adapter / primitive への登録。`runtime-validation-os-adapter.ts`（R-A4: binding を import してよい唯一の module） | 本物の process を起こす経路 | RV の run の内部だけで、package の entry から export しない例外 | **HDR-03**（Policy の決定） |
| F-64B-7 | HD-0011 で P2 として WP6-4B2 に引き継ぎ | — | Gate 2〜4 の拒否で lease を縮める | §4 | 案 B（§4） | HD-0012（4B2-α） |
| N-B7 | 未解決（HD-0011） | TEST: gate の観測で補う | production: backend の未回収 process の検査が見える構成 | wrapper の後ろで、未回収の子 process を backend が数えられない | permit の検査を本物の transport の中に置く（§3.1） | HDR-02 案 A の範囲 |
| N-B8 | 未解決（P2） | TEST: fake の結果を EXITED_0 / EXITED_NONZERO / UNCONFIRMED に分類 | production: supervisor の所有権の記録からの分類 | 合成の観測を production の証拠と誤る | §3.2 の閉じた写像 | HD-0012（設計の承認）、実測は人間の実行 |
| N-B9 | 未解決（P2） | TEST: fake の `list` | production: `limactl list` に頼らない不在の確認 | `list` の出力の欠落・形式の変化で、存在する VM を不在と誤る | 2 つの情報源（§3.3） | HD-0012、HDR-07（Lima の pin） |
| Gate 2 の production 専用の規則 | `checkVmCreationBinding` にあり、到達しない（HD-0010 追補 §5） | `config_writer_not_approved`、`backend_not_real_transport` | production の admission の経路での動的な確認 | 他に確かめる層がない（HD-0010 の M-G2-all） | production の driver で Gate 2 を必須にし、boundary で順序を固定。production の admission を試験用に作る手段は作らない | HD-0012（4B2-β の時） |
| HDR-33（production lease） | HD-0004: TEST の lease の静的な固定だけを承認。production の発行方式は**未承認** | なし（`production_lease_not_implemented`） | 発行関数 | 呼び出し元を固定できないと、readiness を経ない lease ができる（N-P1-12） | §2.3 | **HDR-33-P** |
| HDR-35 | 未決 | なし | grant の bindings の `notAfterEpochMs` | lease の期限が run の予算だけで決まる | 期限を grant に結びつける | HDR-35 |
| WP6-5R / HDR-22・HDR-28 | 未決 | なし | registry の authority（envelope の検証、`run-registry.ts`、`private-ledger-store.ts`） | `instanceof PrivateRunRegistry` は authority の根にできない（N-P1-11） | WP6-5R を先に行う | HDR-22、HDR-28 |
| HDR-07 | 未決（Lima の pin） | VERIFIER の binding の発行の条件（pin がないので今は発行されない） | Lima の binary の pin | production の admission には VERIFIER の host binding が要る | pin を決める | HDR-07 |

## 2. A. WP6-4B2 Architecture

### 2.1 Authority Boundary（TEST と Production の分離）

既存の仕組みをそのまま使う。新しく加えるのは、RV 専用の production authority の構築の経路と production lease の発行だけ。

| 層 | TEST（現行） | Production（設計） | 分離の仕組み（既存） |
| --- | --- | --- | --- |
| Human Authorization | 試験の鍵の envelope（`authorizeRuntimeValidationCore`） | `authorizeRuntimeValidation`。anchor は `TRUSTED_OPERATION_KEYS`（今は空）、nonce は durable registry で消費 | TEST の lease は trusted key の grant を拒否する（I8 `trusted_key_grant_not_test`） |
| Admission | `admitRuntimeValidationCore`（root の検査を注入） | `admitRuntimeValidation`（本物の private root の検査、VERIFIER の evidence と host binding が必須） | `PRODUCTION_ADMITTED` と TEST の集合は排他。production の admission は試験では作れない |
| Lease | `issueTestRuntimeValidationLease`（entry からだけ） | **新規**: production lease の発行（HDR-33-P）。production の admission からだけ、一度だけ | `TEST_LEASES` と `PRODUCTION_LEASES` は排他。`isProductionLease` は今は常に false |
| Permit | lease の effect の計画と slot | 同じ。変更しない | permit は lease の module だけが作る。一度だけ |
| Transport | `RvLimaTransport`（TEST_DOUBLE の inner だけ） | **新規**: `AsyncRealLimaTransport` の lease の構築（`fromRunLease`）。承認された adapter の上で、command ごとに permit の slot を消費する | 認可は class の private な field（WP6-1a）。`transportAuthorityOf` は本物の class を先に読む |
| Writer | `openTestRuntimeValidationConfigWriter`（TEST_DOUBLE） | `openRuntimeValidationConfigWriter`（APPROVED、既存） | `APPROVED_RUNTIME_VALIDATION_WRITERS` は factory の中だけ。APPROVED の writer は TEST の lease に束縛できない（既存） |
| Backend | TEST の driver が gate の上に作る | production の driver が、production transport・APPROVED writer・configBinding で作る | `limaBackendProvenance`、C-BK（`limaBackendTransportIs`） |
| 実行の開始 | 試験 | 人間が Terminal から起動する launcher（WP6-9、R-A6） | Policy の `human_terminal_runtime_validation_one_vm`。Kiro は実行しない |

### 2.2 Components / Responsibilities

| Component | 責務 | 状態 |
| --- | --- | --- |
| `runtime-validation-authorization.ts` | 署名、鍵、nonce の一度だけの消費、grant | 既存。HDR-35 で期限を足す（OPEN） |
| `runtime-validation-readiness.ts` | Phase A、VERIFIER の evidence と host binding | 既存。VERIFIER の binding は HDR-07 の後でだけ出る |
| `runtime-validation-entry.ts` | admission、lease の受け渡し、Gate 1（`checkPhaseBHostBinding`）、Gate 2（`checkVmCreationBinding`） | 既存。production lease の入口を足す（4B2-β） |
| `runtime-validation-lease.ts` | lease、permit、effect の slot、creation の区分、完了の規則 | 既存。production lease の発行を足す（4B2-β、HDR-33-P） |
| `async-process-transport.ts` | 本物の Lima の transport、process の結果の分類、`unconfirmedProcesses` | 既存（B2 と共有）。`fromRunLease` を足す（4B2-β、HDR-02 案 A） |
| `async-process-supervisor.ts`、`ownership-journal.ts` | process の開始の所有権、signal の authority、durable な journal、回収 | 既存。変更しない見込み |
| `os-process-binding.ts` | node の `child_process` を使う唯一の module | 既存（source だけ）。HDR-03 の後に adapter として承認 |
| `runtime-validation-os-adapter.ts` | binding を import してよい唯一の module（R-A4） | **新規**（HDR-03 の後） |
| `runtime-validation-phase-b-driver.ts` | TEST の driver | 既存。4B2-α で F-64B-7 を直す |
| production の driver | production の lease の下で S3〜S7、S10、S11 を進める | **新規**（4B2-β）。TEST の driver と同じ gate の順序。共通部分の抽出は実装時に判断（不要な抽象化はしない） |
| `lima-backend.ts` | VM の作成・削除の手順 | 既存（B2）。**変更しない** |

### 2.3 Production lease の発行条件（HDR-33-P の設計案。OPEN）

production lease は、次の**すべて**が成り立つときだけ、`beginRuntimeValidationRun` の production の分岐から一度だけ出る。

1. admission が `PRODUCTION_ADMITTED` にあり、まだ lease を出していない（既存の `LEASED_ADMISSIONS`）。
2. admission に VERIFIER の host binding がある（HDR-07 の後）。
3. grant が `TRUSTED_OPERATION_KEYS` の鍵で検証済みで、durable な registry で消費済み（`CLAIMED`）。lease の run・nonce と同じであること。
4. registry が `openForRuntimeValidation` で開かれている（WP6-5R の後）。`instanceof` を authority の根にしない（N-P1-11）。
5. 期限: grant の `notAfterEpochMs`（HDR-35）と run の予算の短い方。
6. 呼び出し元の固定: 静的な boundary（HDR-33 と同じ形）に加え、production の分岐は launcher（WP6-9）からだけ到達する。同じ process の中の任意の code に対する完全な防御ではない（N-P1-12、**NOT_PROVEN**）。

### 2.4 State Transition（WP6-4B2 の範囲）

```mermaid
stateDiagram-v2
  [*] --> EXECUTION: production lease の発行（§2.3）
  EXECUTION --> EXECUTION: S3 → S4 → S5 → S6 → S7（すべての gate を通り、slot が揃う）
  EXECUTION --> CLEANUP_ONLY: S3〜S7 の拒否・FAILED（effect なし、または確定した失敗）
  EXECUTION --> RECOVERY_REQUIRED: UNKNOWN / UNCONFIRMED の観測 / effect の後の不整合
  CLEANUP_ONLY --> CLEANUP_ONLY: S10（削除の確認）
  EXECUTION --> CLEANUP_ONLY: S7 の後の S10 の開始
  CLEANUP_ONLY --> CLOSED: S10 SUCCEEDED（§3.4 の 4 条件）→ S11
  CLEANUP_ONLY --> RECOVERY_REQUIRED: S10 の確認ができない
  RECOVERY_REQUIRED --> [*]: 人間の回収（このコードには API なし）
  CLOSED --> [*]
```

- S8（起動）と S9（guest）は WP6-4B2 に含めない（WP6-5、WP6-6）。WP6-4B2 の production effect は、`list`、`create`、`delete` の 3 種の command だけ（OPEN: 範囲の確定は HD-0012 で決める）。

### 2.5 Trust Boundary

| 境界 | 信頼するもの | 信頼の限界 |
| --- | --- | --- |
| 人間の鍵 | 秘密鍵は repository の外 | 鍵の扱いは人間の責任。repository は公開鍵だけを持つ |
| host の OS、Node.js、libuv | process の exit、reap、signal の意味 | **NOT_PROVEN**（os-process-binding の Limits）。合成の試験では示せない |
| Lima の binary | 出力の形式と exit の意味 | HDR-07 の pin の後だけ。Lima の状態の完全さは **NOT_PROVEN** |
| file system（同じ user） | identity と digest の照合の時点の値 | TOCTOU（O-1）。同じ user による差し替えは防げない |
| 同じ process の中の code | 静的な boundary と module の private な brand | 任意の code に対する完全な防御ではない（N-P1-12） |
| 合成の試験 | fake で示した論理 | production の Evidence ではない |

### 2.6 Fail-closed Rules

1. authority の鎖のどこかが欠ければ、production の object を作らない（例外ではなく、閉じた理由の拒否）。
2. permit の slot は、command を発行する object（本物の transport）の中で、command の前に消費する。消費できなければ発行しない。
3. 観測できない結果は UNCONFIRMED で、成功にも確定した失敗にもしない。
4. effect の後の不整合、UNCONFIRMED、journal の書き込みの失敗は、すべて RECOVERY_REQUIRED。
5. effect の前の拒否は CLEANUP_ONLY（F-64B-7、§4）。
6. RECOVERY_REQUIRED の lease と、未解決の所有権がある registry では、次の run を始めない（既存）。
7. production の結果の Evidence は、production の record からだけ作る。TEST の結果は受理しない（既存の `execution_record_not_production`）。

### 2.7 Production Effect の発行条件（S7 の create を例に）

すべてを満たすときだけ、本物の `limactl create` が発行される。

1. production lease が EXECUTION で、S7 の permit が出ている（target は公開済みの VM 名）。
2. Gate 1（S7 の host binding、公開済み構成）、Gate 2（production 専用の規則を含む）、Gate 3、Gate 4 を順に通る。
3. 構成は S6 で一度だけ公開され、S7 では検証だけ（`config_verify`）。
4. transport は `fromRunLease` で作られた production transport で、承認された adapter の上にあり、この lease に束縛されている。
5. supervisor が START_INTENT を journal に durable に書いた後でだけ、開始を要求する（既存）。
6. 開始は人間の Terminal の launcher の process の中だけ（Policy）。

### 2.8 Cleanup / Recovery Boundary

- cleanup（S10）の権限は、lease の `cleanupTarget`（S7 の target）の VM だけ。
- 他の VM、他の run の VM、Lima home の外は触らない（既存の `other_trial_vm_present` ほか）。
- RECOVERY_REQUIRED の回収は、このコードに API を作らない。人間が、検証できる evidence と別の gate で行う（ownership journal の既存の方針）。

## 3. Process Supervision（N-B7、N-B8、N-B9）

### 3.1 N-B7: 未回収の process が backend から見えない問題

- 原因: backend の検査は `t instanceof AsyncRealLimaTransport ? t.unconfirmedProcesses : 0`（`lima-backend.ts` 552 行）。transport の前に wrapper（TEST の `RvLimaTransport`）があると 0 になる。
- 方針: production では wrapper を backend の前に置かない。permit の検査を `AsyncRealLimaTransport` の lease の構築（`fromRunLease`）の中に置く。
  - backend は本物の transport を直接持つので、`unconfirmedProcesses` が見える。`lima-backend.ts` は変更しない。
  - WP6-0 の設計（`fromRunLease`、r4 の N-P1-6「command ごとの lease の検査を transport の最初の文と OS の adapter の中に置く」）と同じ。
- 代わりの案（不採用）: backend に wrapper の数を読ませる。B2 の共有の module を変えることになる。
- 残り: `fromRunLease` は `async-process-transport.ts`（B2 と共有）の変更になる。HDR-02 案 A の範囲の確認が要る（OPEN）。

### 3.2 N-B8: FAILED と UNKNOWN の区別

production の観測は、supervisor と transport の既存の分類から、閉じた写像で作る。

| supervisor / transport の結果 | 観測 | 意味 |
| --- | --- | --- |
| 子の exit を観測、reap を確認、group が GONE、出力が完全、release 済み、exit code 0 | EXITED_0 | process は終わった（OS の上の意味は **NOT_PROVEN**） |
| 同じで exit code が 0 以外 | EXITED_NONZERO | 確定した失敗。ただし Lima の副作用（VM が残る）は別に確かめる（S10-3 と同じ） |
| `PROCESS_OWNERSHIP_UNCONFIRMED_REASONS` のどれか（REAP_UNCONFIRMED、CHILD_STATE_UNKNOWN、ADAPTER_THREW ほか）、TIMED_OUT、CANCELLED、出力の切り捨て、journal の失敗 | UNCONFIRMED | process が残っているかもしれない |
| 開始を要求していない（NO_CHILD_CONFIRMED） | なし | effect なし |

- PID だけに頼らない: 所有権は、journal の `session`（Controller の process ごとの乱数）、`recordId`、`attempt`、START_INTENT の command で識別する。PID と PGID は診断用だけで、crash の後に signal を送る権利にならない（既存）。
- 終了の確認: 1 つの記録が RESOLVED になるのは、NO_CHILD_CONFIRMED か、REAP_CONFIRMED + GROUP_GONE + HANDLE_RELEASED の後だけ（既存）。
- timeout: supervisor の期限で SIGTERM → SIGKILL（authority がある間だけ）→ 期限つきの reap → group の probe。確認できなければ UNCONFIRMED と未解決の所有権（既存）。

### 3.3 N-B9: VM の不在の確認

S10 の「不在」（場合 A）は、次のすべてで判定する。1 つでも欠ければ UNKNOWN（RECOVERY_REQUIRED）。

1. `limactl list` が EXITED_0 で、出力が切り捨てられず、parse でき、行の数と形が pin した Lima の形式に合う。
2. その中に対象の VM 名がない。
3. 独立した情報源: Lima home の下の instance の directory（`<LIMA_HOME>/<vmName>`）が存在しない。lstat の読み取りだけで、file は変更しない。
4. ownership journal に、この run の未解決の記録がない。

- 3 の追加は、host の読み取り検査（`lima-host-checks.ts` の形）で行う。Lima の状態が instance の directory だけにあるかは **NOT_PROVEN**（HDR-07 の pin と実測で確かめる）。
- 2 つの情報源が食い違えば UNKNOWN。

### 3.4 S7 の ISSUED_UNKNOWN の後の S10（HD-0008 §2 の 4 条件の production の形）

1. 作成の process の終了: create の command の ownership の記録が RESOLVED（§3.2）。RESOLVED でなければ、S10 は SUCCEEDED にならない。
2. 削除または不在: `delete` の EXITED_0 と、その後の §3.3 の不在の確認。
3. 未確認の観測がない: この lease の UNCONFIRMED が 0 で、journal に未解決の記録がない。
4. slot・backend の結果・ledger の整合: 既存の lease の規則と DELETE_VERIFIED。

- **NOT_PROVEN:** `limactl create` が、自分の process group の外に作業を残さないこと。たとえば別の session の daemon がこれに当たる。`limactl start` が host agent を起こすことは知られているが、S8 なので範囲の外。create についての実測がない。

### 3.5 合成の試験で証明できないこと

| 事項 | 区分 |
| --- | --- |
| 本物の OS での exit、reap、signal、group の意味 | NOT_PROVEN |
| Lima の `list` の出力の完全さ、instance の directory との対応 | NOT_PROVEN |
| `limactl create` が daemon を残さないこと | NOT_PROVEN |
| fsync の durability（macOS では drive の cache を flush しない） | NOT_PROVEN |
| 同じ user による file の差し替えの防止（TOCTOU） | 防げない（O-1） |
| 実際の timeout の長さが十分であること | NOT_TESTED（実測が要る） |

## 4. Recovery / Lease Safety（F-64B-7）

### 4.1 問題

- TEST の driver で Gate 1 が拒否すると、lease は CLEANUP_ONLY に縮む（`checkPhaseBHostBinding` の中の `revokeLeaseExecution`）。
- Gate 2・Gate 3・Gate 4 の拒否は `no(...)` を返すだけで、lease は EXECUTION のままになる。HD-0010 の M-G3c0、M-F6+G3b′、M-G2r+、M-G2a++ で観測した。
- 今の source の既知の状態では Gate 1 が先に拒否するので、この経路には届かない。
- それでも次の 2 つの問題がある。
  - 同じ lease で S7 をもう一度呼べる。gate の規則は決定的だが、file を戻せば 2 回目に通りうる（TOCTOU の窓が広がる）。
  - Gate 1 の拒否と扱いが揃っていない。

### 4.2 案の比較

| 観点 | A. すべての拒否を CLEANUP_ONLY | B. 拒否の種類で CLEANUP_ONLY / RECOVERY_REQUIRED を分ける | C. 現行を維持し、別の Recovery Gate で制御 |
| --- | --- | --- | --- |
| 安全性 | 高い。拒否の後は実行できない | 高い。effect の後の拒否は回収に回る | 中。EXECUTION のままの間、再試行の窓が残る |
| 実装量 | 小さい（driver の拒否の箇所で `revokeLeaseExecution`） | 小さい（A に加え、UNCONFIRMED の観測か発行済みの effect があれば `markLeaseRecoveryRequired`） | 大きい（新しい gate と状態） |
| 既存の設計との整合 | Gate 1（S4・S7 は CLEANUP_ONLY）と一致 | Gate 1（S10 は RECOVERY_REQUIRED）と lease の UNKNOWN の扱いにも一致 | 新しい仕組みが増える |
| 再試行 | 不可（新しい Human Authorization が要る） | 不可（同じ） | 可能。ただし Gate 2〜4 の拒否は決定的なので、再試行で直る場面がない |
| S10 への影響 | effect がないので NOT_ISSUED。S10 は listing だけで閉じられる | 同じ。effect の後なら RECOVERY_REQUIRED | 変わらない |

### 4.3 推奨: 案 B

- Gate 2・Gate 3・Gate 4 の拒否は S7 の permit の前で起き、effect がない。そのため CLEANUP_ONLY にする（`revokeLeaseExecution(lease, 'vm_creation_gate_<rule>')`）。今の gate では、これは案 A と同じ動きになる。
- 拒否の時点で、この lease に UNCONFIRMED の観測があるか、create の slot を消費済みなら、RECOVERY_REQUIRED にする。今の順序ではこの状態に届かないが、将来の順序の変更に備える。
- production の driver も同じ規則にする。
- 実装の場所は TEST の driver（WP6-4B1 の source）と、production の driver（新規）。この設計の段階では変更しない。4B2-α の承認の後に直す。

## 5. B. Implementation Work Packages

安全の境界が独立しているところでだけ、実装の gate を分けた。

| WP | Scope | 対象 Source | Test | Mutation | Acceptance Criteria | 依存 | Risk |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **4B2-α** Lease Safety（TEST-only） | F-64B-7 の案 B を TEST の driver に入れる。観測の写像の型（§3.2 の閉じた集合）を TEST の範囲で定める | `src/runtime-validation-phase-b-driver.ts` | `test/stage2b-phase-b-driver.test.ts`（Gate 2〜4 の拒否の後の CLEANUP_ONLY、UNCONFIRMED があるときの RECOVERY_REQUIRED、同じ lease での S7 の再試行の拒否）。HD-0010 の到達確認の mutation を流用して、Gate 2〜4 の拒否の状態を作る | 縮める呼び出しを消す、RECOVERY_REQUIRED の条件を消す、縮める前に return する | 新しい authority・export・Policy の変更がない。既存の 287 件と回帰の 7 command が PASS。mutation の判定は HD-0010 と同じ基準 | なし（今の Policy で可） | 低。TEST の範囲だけ |
| **4B2-β** Production Authority Chain と RV Production Transport（到達できない code） | production lease の発行（§2.3）、APPROVED writer と production lease の束縛、production の driver、`AsyncRealLimaTransport.fromRunLease`（command ごとの permit の消費）、§3.2 の観測、§3.3 の不在の確認、§3.4 の 4 条件 | entry、lease、config-writer、`async-process-transport.ts`（B2 と共有）、新しい production の driver、`lima-host-checks.ts`（読み取りの検査の追加） | fake の adapter（REAL_WITH_TEST_ADAPTER）での S3〜S7・S10・S11、authority の鎖の各段の拒否、TEST と production の混同、構築の偽造、`fromRunLease` が鍵・flag・adapter なしで必ず拒否すること | 各 authority の検査の削除、permit の消費の位置の移動、観測の写像の弱め、不在の情報源の片方の削除 | どの production の object も、鍵が空・flag が false・adapter が空の今の状態では作れない（静的と動的の両方）。B2_SMOKE_1VM と CANDIDATE_RUN が拒否のまま（Policy の条件）。`lima-backend.ts` は変更なし | **HDR-02 案 A、HDR-03、HDR-33-P、HDR-35、WP6-5R（HDR-22、HDR-28）、HDR-07** | 高。B2 と共有する module の変更。決定が揃うまで実装しない |
| 範囲外: 有効化 | 鍵の登録、flag、adapter の承認、Lima の pin | — | — | — | — | WP6-10（L3） | — |
| 範囲外: 実行 | 人間が Terminal から 1 回行う | — | — | — | — | Policy の `human_terminal_runtime_validation_one_vm` | — |

- 4B2-β を細かく分けない理由: production lease、production transport、production の driver は、1 つの authority の鎖の部品で、片方だけでは試験も意味をなさない。ただし、HDR-03 が決まらなければ adapter の承認の部分だけを除き、fake の adapter で検証する形にできる。

## 6. C. Verification Plan

| 区分 | 何を示すか | 何を示せないか |
| --- | --- | --- |
| Static（boundary、source の文字列、import graph、flag、export） | 呼び出し元の固定、gate の順序の目印、到達できないこと、TEST と production の module の分離 | 制御の流れ、実行時の値、任意の code に対する防御（N-P1-12） |
| Synthetic（注入した fake、一時 directory） | 状態遷移、拒否の規則、slot と観測と ledger の整合、mutation の検出 | 本物の OS・Lima・file system の振る舞い |
| Integration（fake の adapter の上の本物の transport の class、REAL_WITH_TEST_ADAPTER） | transport・supervisor・journal・backend の結合、`unconfirmedProcesses` の伝わり方（N-B7） | 本物の process |
| Production Evidence（人間の Terminal での実行） | 1 回の実測。exit・reap・Lima の出力・不在の確認の実際 | 1 回の実測を超える一般化。Kiro は実行も Evidence の生成もしない |

| 種類 | 計画 |
| --- | --- |
| Positive | 4B2-α: 正常系の S3〜S11 が変わらないこと。4B2-β: fake の adapter での S3〜S7・S10・S11 |
| Negative | authority の鎖の各段の欠落、TEST と production の混同、二重の消費、別の run の lease、別の lease の transport |
| Mutation | 各 gate の条件の削除と弱めを、単独と複合で行う。到達の確認を必ず添える（HD-0010 の基準）。等価は制御の流れから示す |
| Failure Injection | adapter の throw、開始の不確定、journal の書き込みの失敗、出力の切り捨て、`list` の parse の失敗 |
| Timeout / Unknown | 開始・exit・reap の各期限。UNCONFIRMED が S10 を閉じさせないこと |
| Recovery | RECOVERY_REQUIRED の lease で次の run が始まらないこと。回収の API がないこと |
| Evidence Integrity | production の record からだけ Evidence を作ること。TEST の結果の拒否。journal の chain の検証 |
| Rollback / Cleanup | S10 の 4 条件。cleanup の target が lease の S7 の target だけであること |

- 4B2-α は Synthetic と Static だけで完結する。4B2-β の Integration は fake の adapter まで。Production Evidence は WP6-4B2 の外にある。

## 7. D. HD-0012 Draft（**未承認の案**）

```
Decision-Id: HD-0012
Decision-Status: DRAFT — NOT APPROVED
Decision-Date: (human)
Decided-By: (human)
Scope: WP6-4B2-α Lease Safety (F-64B-7), TEST-only; WP6-4B2 design acceptance
Baseline-Commit: (the commit of this design document)
Policy-SHA256: 24366323ad6cbc0e47102ae1cd47e3c1dd281b47b93a8c4e433d5e3bff701755
Implementation-Authorized: (YES for WP6-4B2-α only / NO — human)
Execution-Authorized: NO
Signature: NONE

## 1. 承認する設計（案）
- stage2b-wp6-4b2-design.md の §2〜§6 を WP6-4B2 の設計の基準として採用する。
- F-64B-7: 案 B。

## 2. Implementation Scope（案）
- WP6-4B2-α だけ。
- Source: packages/runner-controller/src/runtime-validation-phase-b-driver.ts
- Test: packages/runner-controller/test/stage2b-phase-b-driver.test.ts
- Docs: HD-0012 の記録、実装報告。

## 3. Authorized Operations（案）
- TEST の driver の Gate 2〜4 の拒否で lease を縮める変更と、その試験。
- 注入した fake と一時 directory での Test と Mutation の実行。

## 4. Prohibited Operations
- WP6-4B2-β の実装（production lease、production transport、production の driver、fromRunLease、adapter の承認）。
- Policy、pin 済みの test、production flag、index.ts、B2 の既存の code の変更。
- trust key の登録、Production Authority の発行・有効化。
- Real OS Adapter / Real Transport の実行、Lima・VM・guest・network の操作、production private root への access。
- main への merge、PR、force push。

## 5. Authority Boundary
- 新しい authority、export、Policy の解釈を加えない。TEST の lease だけ。

## 6. Acceptance Criteria
- Gate 2・Gate 3・Gate 4 の拒否の後、lease が CLEANUP_ONLY。UNCONFIRMED の観測か発行済みの create があれば RECOVERY_REQUIRED。同じ lease で S7 を再び要求できない。
- 既存の Stage 2B と boundary の test、回帰の 7 command がすべて PASS（終了コードを記録）。
- Mutation は単独と複合を分け、到達の確認を添え、毎回 SHA-256 で復元を確かめる。
- static、synthetic、NOT_RUN を分けて報告する。

## 7. Stop Conditions
- 範囲外の file の変更が要る。
- Policy・authority の解釈が曖昧。
- 既存の test の失敗の原因が分からない。
- mutation の復元が一致しない。

## 8. GO / NO-GO
- WP6-4B2-α の実装: GO を推奨。
- WP6-4B2-β の実装: NO-GO（HDR-02 案 A、HDR-03、HDR-33-P、HDR-35、WP6-5R、HDR-07 の決定の後に別の HD で判断）。
- Production Execution: NO-GO。
```

## 8. 未解決の指摘

| ID | 状態 | 内容 |
| --- | --- | --- |
| F-64B-7 | OPEN（P2） | §4。4B2-α で直す案 |
| N-B7 | OPEN | §3.1。4B2-β で `fromRunLease` |
| N-B8 | OPEN（P2） | §3.2。写像の設計だけ。OS の上の意味は NOT_PROVEN |
| N-B9 | OPEN（P2） | §3.3。2 つの情報源。Lima の状態の完全さは NOT_PROVEN |
| HDR-02 案 A、HDR-03、HDR-33-P、HDR-35、HDR-22、HDR-28、HDR-07 | OPEN | §1.2 |
| N-P1-11、N-P1-12 | OPEN | registry の authority の根、同じ process の中の code に対する防御 |
| O-1（TOCTOU）、O-2、O-9 | OPEN | O-2 は §3.1 の方針で production の側を閉じる案 |
| W-1（新規） | OPEN | WP6-4B2 の production effect の範囲（`list`、`create`、`delete` だけで、S8・S9 を含めない）は、この文書の提案。HD-0012 か後の HD で確定する |
| W-2（新規） | OPEN | `fromRunLease` は B2 と共有する `async-process-transport.ts` の変更になる。HDR-02 案 A の Policy の文言が、B2 の module への RV の分岐の追加を許すかを確かめる必要がある |
| W-3（新規） | NOT_PROVEN | `limactl create` が process group の外に作業を残さないこと（§3.4） |
| W-4（新規） | OPEN | 共通の gate の順序を TEST と production の driver で共有するか（抽象化の要否）。不要な抽象化は避ける方針で、実装時に決める |

## 9. GO / NO-GO の推奨

| 対象 | 推奨 |
| --- | --- |
| HD-0012（WP6-4B2-α の実装、TEST-only） | **GO**（独立監査の後） |
| WP6-4B2-β の実装 | **NO-GO**（§1.2 の Human Decision が揃うまで） |
| Production Authority の有効化、Production Execution | **NO-GO** |
