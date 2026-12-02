# Stage 2B WP6-2 run lease の architecture と実装の準備（設計だけ・未実装・未実行）

| 項目 | 値 |
|---|---|
| 基準の commit | `7462f694d2e44641cb82aac07d8aafb1646ce44f` |
| Human Decision | HD-0001（`Execution-Authorized: NO`） |
| Policy の SHA-256 | `24366323…bff701755`（照合して一致。変更しない） |
| pin した試験 | `7183ddaf…a6a1c3`、`0bb18d1a…97a7a88`（照合して一致。変更しない） |
| 方法 | source を読むこと、読み取りだけの import graph の計算と模擬、合成の値による probe 1 件（§1） |
| 変更 | この文書を追加しただけ。code、試験、Policy、pin、B2 の gate、Studio、Candy、B1 の evidence は変えていない |

**r2 / r3 との関係:** r2 §3 の段階 S1〜S12、§4 の失敗 F2〜F12、r2 §6.2 の L1〜L8 を土台にする。r3 §7 の「WP6-2 = entry の中の run lease」は、r4 R4-C7 と WP6-1b の後の実際の依存（readiness と entry が factory を import する）により、**葉の module `runtime-validation-lease.ts`** に置き換える。

---

## 0. 結論

| 対象 | 判断 |
|---|---|
| 葉の lease module | 作れる。提案の graph（§3）で新しい循環はなく、package の entry から届く module は 45 のまま、lease の closure に禁じた module は入らない |
| lease の発行の authority | **実行時の認証は一部しかできない。** 葉の module は admission の brand を持つ entry を import できないので、「readiness の GO を経た」ことを自分では確かめられない。WP6-2 は TEST の lease だけを発行し、PRODUCTION の発行関数は作らない（§2.3、HDR-33） |
| 新しい P1（重要） | TypeScript の `private constructor` は実行時には何も守らない。`new AsyncRealLimaTransport(…, 'REAL_GATED')` で `REAL_GATED` の object が作れることを合成の probe で確かめた（§1 E3）。下流の拒否（B2 の定数、承認済み adapter）は保たれているが、WP6-1a の「`REAL_GATED` を付ける方法はない」という主張は誤り。同じ形の class が他に 5 つある（§7 N-P1-11） |
| WP6-2 の非実行の実装 | **条件付きの GO**（§8）。N-P1-11 の扱い（先に直すか、lease の設計で依存しないか）と HDR-33 の承認が条件 |
| Phase A の GO | **到達できない**（HDR-31、鍵が空、HD-0001。§6.4） |
| 実行 | **NO-GO** |

---

## 1. 確かめた事実（Evidence）

**環境:** macOS（darwin）、zsh、Node.js v26.8.1。private root、`.phantom-private`、環境変数、鍵は読んでいない。

| # | 何を | command（要約） | 終了 code | 結果 |
|---|---|---|---|---|
| E1 | 基準 | `git rev-parse HEAD`、`shasum -a 256`（Policy と pin） | 0 | すべて一致 |
| E2 | 提案の import graph | `node -e`（src の static import を読み、提案の辺を足して強連結成分と到達を計算。書き込みなし） | 0 | §3 の表 |
| E3 | TS の private constructor | `node --input-type=module`（`new AsyncRealLimaTransport(fakeAdapter, {}, { decision: 'AUTHORIZED' }, 'REAL_GATED')` を作り、authority を読むだけ。`run` は呼ばない） | 0 | 作れた。`transportAuthorityOf` = `REAL_GATED`、`backendTransportRule` = `real_transport_not_authorized`、`adapterApproved` = false |

E3 は合成の観測で、実測の Evidence ではない。process、Lima、VM、network は使っていない。

**source の事実（lease の設計に効くもの）:**

| 事実 | 場所 |
|---|---|
| admission は entry の `ADMITTED` / `PRODUCTION_ADMITTED`（WeakSet）でだけ本物と分かる。中身は凍結した data（runId、nonce、privateDataRoot、limaHome、evidenceOrigin、vmConfigDigest）で、grant の参照を持たない | `runtime-validation-entry.ts` 22〜59 行 |
| grant は authorization の `ISSUED_GRANTS` / `CLAIMED_GRANTS` で分かる。admission を作る時に entry が claim する | `runtime-validation-authorization.ts` 185〜208 行、entry 55 行 |
| grant の bindings は expected（6 field）、anchor、clock（authorization の時の reading）だけで、**`notAfterEpochMs` を持たない** | 同 194〜203 行、62〜69 行 |
| `authorizeRuntimeValidationCore` は呼び出し側の anchors と record（`NonceConsumptionRecord` の形の object）を受ける。TEST の grant は誰でも作れる。本番との違いは anchor が `TRUSTED_OPERATION_KEYS`（空）にあるかどうか | 同 54〜60、106〜178 行 |
| `PrivateRunRegistry` の constructor は TS の `private` だけで、実行時の token の検査がない。`open` の `checkRoot`（test root だけ、`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`）を通らずに instance を作れる | `run-registry.ts` 316〜320 行 |
| readiness の `verifyNonceRegistry` は `instanceof PrivateRunRegistry` と `isHeld()`、root の一致、`activeRunId`、`consumedNonces`、`audit()` を見る | `runtime-validation-readiness.ts` 196〜205 行 |
| pin した `stage2b-entry-admission.test.ts` は entry の 6 つの export、`admitRuntimeValidation` と `admit` の本文の文字列、`executeRuntimeValidation` の rule の列を固定する | 同 21、160〜175 行 |
| 実行の定数（`REAL_EXECUTION_ENABLED` ほか）は false、鍵は空 | WP6-1a / 1b の報告 §10 と同じ（変更なし） |

---

## 2. 葉の module `runtime-validation-lease.ts`（Task 1）

### 2.1 import の制約

| 許す import | 理由 |
|---|---|
| `runtime-validation-authorization.ts` | grant の状態と bindings、`STAGE_2B_APPROVED_LIMITS.runBudgetMs`、`TRUSTED_OPERATION_KEYS` |
| `run-registry.ts` | registry の lock と run の同一性の検査（**sensor として使う。authority の根にはしない**。N-P1-11） |
| `host-clock.ts` | `isIssuedHostClockReading` |
| `lima-command.ts` | `VM_NAME_PATTERN` |

| 禁じる import（boundary の規則で固定） |
|---|
| `runtime-validation-entry`、`-readiness`、`-acceptance`、`-config-writer`（factory）、`lima-backend`、`async-process-transport`、`process-transport`、`transport-authority-view`、`os-process-binding`、`os-clock-timer`、`vm-config-writer`、`host-clock-source`、`src/testing/*`、`node:*`（file、process、timer を使わない） |

### 2.2 authority の所有の表

| 対象 | 持ち主 | 作る関数 | 本物と分かる仕組み | WP6-2 で作るか |
|---|---|---|---|---|
| TEST の lease | lease module | `issueTestRuntimeValidationLease(input)` | module の中の `LEASES`（WeakMap: handle → 状態）と `TEST_LEASES`（WeakSet）。handle は module の中で作る凍結した object（**class の constructor を使わない**） | 作る |
| PRODUCTION の lease | lease module | **なし** | `PRODUCTION_LEASES`（WeakSet）。`.add(` は 0 か所（boundary で固定） | 作らない |
| step の permit | lease module | `requestLeaseStep(lease, step, ctx)` | `PERMITS`（WeakMap: permit → { lease, step, used }） | 作る |
| step の receipt | lease module | `completeLeaseStep(permit, outcome)` | `RECEIPTS`（WeakMap: receipt → { lease, step }） | 作る |
| admission の消費 | entry | `beginRuntimeValidationRun(admission, ctx)`（新規） | entry の `LEASED_ADMISSIONS`（WeakSet） | 作る |
| PRODUCTION の admission からの lease | entry | `beginRuntimeValidationRun` の中で `production_lease_not_implemented` を返す | — | 拒否だけ |

### 2.3 発行の前提と、認証の限界

**`beginRuntimeValidationRun(admission, ctx: { grant, registry, reading })`（entry）:**
1. `isAdmittedRuntimeValidation(admission)`。違えば `admission_absent`。
2. admission が `LEASED_ADMISSIONS` にない。あれば `admission_already_leased`。**検査の直後に消費する**（以下が失敗しても admission は使えない）。
3. `isProductionAdmission(admission)` なら `production_lease_not_implemented` で拒否（WP6-2 の範囲）。
4. `issueTestRuntimeValidationLease({ grant, runId: admission.runId, nonce: admission.nonce, privateDataRoot: admission.privateDataRoot, limaHome: admission.limaHome, vmConfigDigest: admission.vmConfigDigest, registry, reading })`。

**`issueTestRuntimeValidationLease(input)`（lease module）の実行時の検査:**

| # | 検査 | rule |
|---|---|---|
| I1 | `runtimeValidationGrantState(grant) === 'CLAIMED'` | `grant_not_claimed` |
| I2 | grant の `runId`、`nonce` が input と同じ | `grant_identity_mismatch` |
| I3 | `runtimeValidationGrantBindings(grant).expected.privateDataRoot === input.privateDataRoot` | `grant_root_mismatch` |
| I4 | この grant からまだ lease を出していない（`LEASED_GRANTS`） | `grant_already_leased` |
| I5 | `isIssuedHostClockReading(reading)` で、grant の clock 以後（`epochMs - uncertaintyMs >= bindings.clock.epochMs - bindings.clock.uncertaintyMs`） | `lease_clock_invalid` |
| I6 | `registry instanceof PrivateRunRegistry`、`isHeld()`、`activeRunId === runId`、`consumedNonces().has(nonce)` | `registry_not_held`、`registry_run_mismatch` |
| I7 | `vmConfigDigest` が `sha256:<64 hex>` | `config_digest_invalid` |
| I8 | anchor が `TRUSTED_OPERATION_KEYS` に**ない**こと（TEST の lease は試験の鍵の grant からだけ出す。本番の鍵の grant は TEST の lease にならない） | `trusted_key_grant_not_test` |

I4 と I1 は、検査が通っても失敗しても、通った時点で `LEASED_GRANTS` に入れる（二度目の試みを拒否する）。

**限界（HDR-33）:**
- 葉の module は「readiness の GO と root の検査を経た admission から来た」ことを確かめられない。確かめるのは entry（呼び出し側）で、lease module はそれを信頼する。
- そのため、`claimRuntimeValidationGrant` を直接呼び、続けて `issueTestRuntimeValidationLease` を呼べば、readiness を経ずに **TEST の** lease が作れる。TEST の lease は本番のどの検査も通らない（TEST と PRODUCTION の集合は排他、PRODUCTION を作る関数はない）。
- 呼び出し側は boundary の規則で固定する（`issueTestRuntimeValidationLease(` は entry だけ、`claimRuntimeValidationGrant(` は entry だけ）。これは既存の `recordFactoryConfigWriter`、`recordTestTransportEntry` と同じ型の保証（同じ process の任意の code は防げない。HDR-18）。
- **PRODUCTION の lease の発行関数を加える前に**、別の review で次を決める: (a) 静的な呼び出し元の固定を本番の authority にも認めるか、(b) 別の構成（実行を別 process に分ける。r2 §2.7）にするか。WP6-2 では決めない。

検討して採らなかった案:

| 案 | 採らない理由 |
|---|---|
| lease を entry の中に置く（r3） | WP6-4 で factory が entry を import すると循環になる（r4 R4-C7。WP6-1b の後は readiness → factory も実際の依存） |
| 最初に呼んだ module に発行の権利を与える（first-claim） | import の順序の攻撃（r3 A4） |
| 発行の時に検証の callback を受ける | callback は呼び出し側が作るので、`() => true` を渡せる |
| admission の brand を葉の module に移す | 記録の関数が export されるので、任意の object を admission にできる（`recordApprovedConfigWriter` と同じ問題） |

### 2.4 run と構成の同一性

lease の状態（module の中だけ。外には凍結したコピーだけを返す）:

| field | 値の出どころ |
|---|---|
| `origin` | `'TEST'`（WP6-2 では常に） |
| `runId`、`nonce` | admission（grant と照合済み） |
| `privateDataRoot`、`limaHome` | admission（grant の bindings と照合済み） |
| `vmConfigDigest` | admission |
| `grant` | 参照（外に出さない） |
| `registry` | 参照（外に出さない。lock の sensor） |
| `issuedAt` | 発行の reading（`epochMs`、`uncertaintyMs`、`monotonicNs`） |
| `deadlineEpochMs` | `bindings.clock.epochMs + STAGE_2B_APPROVED_LIMITS.runBudgetMs`（**grant の `notAfterEpochMs` は bindings にないので使えない。HDR-35**） |
| `lastReading` | 最後に受けた reading（巻き戻しの検出） |
| `state` | `EXECUTION` / `CLEANUP_ONLY` / `CLOSED` / `RECOVERY_REQUIRED` |
| `done` | 済んだ段階と、その receipt |
| `cleanupTarget` | S7 の permit を出した時に記録する VM 名（`VM_NAME_PATTERN`）。以後変えない |
| `revocation` | 最初の失効の理由（以後変えない） |

`leaseView(lease)` は上のうち `origin`、`runId`、`state`、`done` の段階名、`cleanupTarget`、`revocation` だけを凍結したコピーで返す。grant、registry、receipt の参照は返さない。

### 2.5 段階、permit、receipt、単一使用

段階（S1、S2 は lease の前。lease は S3 から始まる）:

| 段階 | 名前 | 種類 | 前の receipt | 許す state |
|---|---|---|---|---|
| S3 | `TRANSPORT_READY` | 実行 | なし（lease の発行） | EXECUTION |
| S4 | `LIMA_INSPECTED` | 実行 | S3 | EXECUTION |
| S5 | `WRITER_OPENED` | 実行 | S4 | EXECUTION |
| S6 | `CONFIG_PUBLISHED` | 実行 | S5 | EXECUTION |
| S7 | `VM_CREATED` | 実行（permit の時に `cleanupTarget` を記録） | S6 | EXECUTION |
| S8 | `VM_VERIFIED` | 実行 | S7 | EXECUTION |
| S9 | `GUEST_DONE` | 実行 | S8 | EXECUTION |
| S10 | `VM_DELETED` | cleanup | `cleanupTarget` があること（S7 の permit を出した後）。対象はその名前だけ | EXECUTION、CLEANUP_ONLY |
| S11 | `RUN_CLOSED` | cleanup | `cleanupTarget` があれば S10 の receipt。なければ不要 | EXECUTION、CLEANUP_ONLY |
| S12 | `EVIDENCE_COLLECTED` | 後処理 | S11 | CLOSED |

**単一使用:**
- `requestLeaseStep(lease, step, { previous, reading, target? })` は permit を一つ返す。同じ段階の permit は一度だけ（`step_already_requested`）。
- `completeLeaseStep(permit, { outcome: 'SUCCEEDED' | 'FAILED' })` は permit を消費する。二度目は `permit_already_used`。
- `SUCCEEDED` なら receipt を返す。receipt は lease と段階に束縛され、次の段階の `previous` として一度だけ使える（`receipt_already_used`）。
- `FAILED` なら receipt を返さず、実行の段階なら lease を CLEANUP_ONLY にする。
- S11 の `SUCCEEDED` で state は CLOSED。S12 の後は何も受けない。

**permit の時の検査（順序を固定）:** lease が本物 → state が段階を許す → registry が held で run が同じ（I6 と同じ）→ reading が発行済みで巻き戻っていない → 実行の段階なら期限の内 → 前の receipt が本物で、この lease のもので、要求される段階のもので、未使用 → 段階が未要求 → S10 は target が `cleanupTarget` と同じ。

**WP6-2 での permit の意味:** 何の効果も持たない。WP6-4 以降で、transport、factory、guest channel が「この段階の、この lease の、未使用の permit」を lease module で確かめてから効果を起こす。WP6-2 では src のどこも permit を受けない（boundary で固定）。

### 2.6 失効、CLEANUP_ONLY、閉じること

| 操作 | 結果 |
|---|---|
| `revokeLeaseExecution(lease, reason)` | EXECUTION → CLEANUP_ONLY。何度呼んでも最初の理由が残る。CLEANUP_ONLY、CLOSED、RECOVERY_REQUIRED では何もしない |
| CLEANUP_ONLY で実行の段階を要求 | `lease_execution_revoked`。state は変わらない |
| `markLeaseRecoveryRequired(lease, reason)` | どの state からでも RECOVERY_REQUIRED（終端）。以後、どの permit も出さない |
| 一方向 | EXECUTION → CLEANUP_ONLY → CLOSED。どこからでも RECOVERY_REQUIRED。戻る遷移はない |

### 2.7 TEST と PRODUCTION の分離

- `TEST_LEASES` と `PRODUCTION_LEASES` は排他。WP6-2 で `PRODUCTION_LEASES.add(` は src に 0 か所。
- permit と receipt は lease の origin を持つ。`isProductionLeasePermit(p)` は WP6-2 では常に false（PRODUCTION の lease がない）。
- TEST の admission からだけ TEST の lease が出る。PRODUCTION の admission は `production_lease_not_implemented`。
- 試験の鍵の grant だけを受ける（I8）。

### 2.8 process の再起動の限界

- lease、permit、receipt、grant、admission はすべて memory の中にある。process が終わると失われ、再発行できない（nonce は registry に durable に消費済み）。
- 次の process の readiness は、registry の閉じていない run（`audit()` の `run_not_closed`）で NO-GO になる。
- recovery は lease を使わない。durable な registry と ledger からだけ導く（r2 §4、HDR-16。WP6-R）。
- lease の state を disk に書くことはしない（Kiro も Runner も private root を新しい形で書かない）。

---

## 3. module の依存の検証（Task 2）

### 3.1 提案の graph（E2 の模擬）

```mermaid
flowchart TB
  subgraph E["[E] package の entry から届く（変更なし、45 module）"]
    IDX["index.ts"]
    AUTH["runtime-validation-authorization.ts<br/>（今は [R]。WP6-5R で [E]）"]
    RR["run-registry.ts"]
    HC["host-clock.ts"]
    LC["lima-command.ts"]
  end
  subgraph R["[R] 届かない"]
    LEASE["runtime-validation-lease.ts（新）<br/>葉: authorization、run-registry、host-clock、lima-command だけ"]
    EN["runtime-validation-entry.ts<br/>+ beginRuntimeValidationRun"]
    RD["runtime-validation-readiness.ts"]
    AC["runtime-validation-acceptance.ts"]
    F["runtime-validation-config-writer.ts（factory）"]
  end
  LEASE --> AUTH
  LEASE --> RR
  LEASE --> HC
  LEASE --> LC
  EN --> LEASE
  EN --> RD
  EN --> F
  RD --> F
  EN <--> AC
  F -. "WP6-4 から" .-> LEASE
```

| 段階 | 循環 | package の entry から届く module | 禁じた module に届くか | lease の closure に禁じた module があるか |
|---|---|---|---|---|
| 今（`7462f69`） | entry ↔ acceptance だけ | 45 | いいえ | — |
| WP6-2 の提案（lease、entry → lease、試験） | 同じ | 45 | いいえ（lease も届かない） | なし（closure は 24 module） |
| WP6-4: factory → lease を追加 | 同じ | 45 | いいえ | なし |
| 反例: lease → entry | **lease、entry、acceptance の循環** | 45 | — | 10 個（entry、readiness、acceptance、factory、lima-backend、2 つの transport、view、vm-config-writer、host-clock-source） |

反例は、葉の制約を破ると何が起きるかを示すために計算した。

### 3.2 証明する性質と、その方法

| 性質 | 方法 |
|---|---|
| 新しい循環がない | 上の計算。実装の WP で boundary の試験に「lease の import は 4 つだけ」と「lease を import してよい src」を入れる |
| package の entry から届く範囲が広がらない | lease を import するのは entry（[R]）だけ。index の graph に lease が入らないことを boundary で確かめる |
| 任意の本番の authority の発行がない | PRODUCTION の lease の発行関数がない。`PRODUCTION_LEASES.add(` は 0 か所。entry は PRODUCTION の admission を拒否 |
| 隔離 OS module への新しい到達がない | lease の closure に `os-process-binding`、`os-clock-timer`、`vm-config-writer`、`host-clock-source` がない（上の計算）。lease は `node:*` を import しない |

---

## 4. 状態遷移（Task 3）

### 4.1 lease の state の遷移の表

| 出来事 | EXECUTION | CLEANUP_ONLY | CLOSED | RECOVERY_REQUIRED |
|---|---|---|---|---|
| 次の実行の段階の permit（正しい前の receipt） | permit | `lease_execution_revoked` | `lease_closed` | `lease_recovery_required` |
| 実行の段階の `FAILED` | → CLEANUP_ONLY | — | — | — |
| S10 の permit（target が一致） | permit | permit | `lease_closed` | `lease_recovery_required` |
| S10 の `FAILED` | → CLEANUP_ONLY（再試行は同じ permit ではできない。HDR-21 で回数を決めるまで、二度目は `step_already_requested` → Human の recovery） | 同じ | — | — |
| S11 の `SUCCEEDED` | → CLOSED | → CLOSED | — | — |
| S11 の `FAILED` | → RECOVERY_REQUIRED | → RECOVERY_REQUIRED | — | — |
| S12 の permit | `step_out_of_order` | `step_out_of_order` | permit | `lease_recovery_required` |
| `revokeLeaseExecution` | → CLEANUP_ONLY | 変化なし | 変化なし | 変化なし |
| `markLeaseRecoveryRequired` | → RECOVERY_REQUIRED | → RECOVERY_REQUIRED | → RECOVERY_REQUIRED | 変化なし |

### 4.2 失敗と異常の表

| 場合 | 検出 | lease の結果 | 返す rule | 残る作業 |
|---|---|---|---|---|
| 違う run の receipt | receipt の lease が違う | EXECUTION なら → CLEANUP_ONLY | `receipt_not_for_run` | cleanup |
| 違う run の registry（`activeRunId` が違う、nonce が未消費） | I6 の再検査 | → RECOVERY_REQUIRED（registry と lease が食い違うので、自分の判断で cleanup しない） | `registry_run_mismatch` | Human の recovery |
| receipt の二重使用 | `RECEIPTS` の使用済みの印 | EXECUTION なら → CLEANUP_ONLY | `receipt_already_used` | cleanup |
| permit の二重の完了 | `PERMITS` の `used` | 変化なし（二度目は無視して拒否） | `permit_already_used` | — |
| 段階の順序の違反（前の receipt がない、違う段階の receipt、段階を飛ばす） | permit の検査 | EXECUTION なら → CLEANUP_ONLY | `step_out_of_order` | cleanup |
| 同じ段階の二度目の要求 | `done` / 要求済みの印 | EXECUTION なら → CLEANUP_ONLY | `step_already_requested` | cleanup |
| 期限切れ（`reading.epochMs + reading.uncertaintyMs >= deadlineEpochMs`） | permit の検査 | 実行の段階: → CLEANUP_ONLY。cleanup の段階は許す（猶予の上限は HDR-21 で決めるまで設けない。WP6-2 では VM が存在しえない） | `lease_expired` | cleanup |
| 時計の巻き戻し（`epochMs` または `monotonicNs` が `lastReading` より前） | permit の検査 | → CLEANUP_ONLY | `lease_clock_regressed` | cleanup |
| 失効した lease で実行の段階 | state | 変化なし | `lease_execution_revoked` | cleanup |
| 発行の失敗（I1〜I8） | 発行の検査 | lease なし。admission と grant は使用済みのまま | 各 rule | 呼び出し側が registry の run を「VM の前に拒否」で閉じる（F2） |
| 偽の lease、permit、receipt（copy、Proxy、`Object.create`、手作り） | WeakMap にない | 変化なし（lease がないので） | `lease_not_issued`、`permit_not_issued`、`receipt_not_issued` | — |
| registry の lock の喪失 | `isHeld()` が false（permit の検査、完了の検査） | → RECOVERY_REQUIRED（cleanup もしない。r3 I4、HDR-29） | `registry_lock_lost` | Human の recovery |
| process の突然の終了 | process の中では検出できない | memory の lease は消える | — | 次の起動で registry の `audit()` が `run_not_closed`。recovery（HDR-16） |

**完了の時の検査:** `completeLeaseStep` も registry の lock を確かめる。lock を失っていたら、outcome にかかわらず RECOVERY_REQUIRED にし、receipt を出さない。

---

## 5. 試験と mutation の計画（Task 4。実行しない）

**新しい `test/stage2b-run-lease.test.ts`:** 試験の鍵、試験の時計（`HostClockAdapter` に台本の source）、OS の一時 directory の test root の registry（hardening の fixture）だけを使う。file を書くので `WRITING_TESTS` に一行加える（boundary の変更）。PRODUCTION の grant、admission、lease、OS の adapter は作らない。

| ID | 入力 | 期待 |
|---|---|---|
| LT1 | TEST の admission から `beginRuntimeValidationRun` | TEST の lease、state EXECUTION、`leaseView` に grant と registry の参照がない |
| LT2 | 同じ admission で二度目 | `admission_already_leased` |
| LT3 | admission でない object、copy、Proxy | `admission_absent` |
| LT4 | PRODUCTION の admission の代わり: `isProductionAdmission` が true になる object は作れないので、静的な検査（entry の分岐が `production_lease_not_implemented` を返し、`PRODUCTION_LEASES.add(` が 0 か所） | — |
| LT5 | I1〜I8 のそれぞれを一つずつ破る（未 claim の grant、runId の違い、root の違い、二度目の発行、時計の不正、他の run の registry、digest の不正） | 各 rule。lease なし |
| LT6 | S3〜S9 を順に、S10、S11、S12 | すべて receipt。S11 の後 CLOSED |
| LT7 | S3 の次に S5 | `step_out_of_order`、CLEANUP_ONLY |
| LT8 | S4 の receipt を S6 の previous に | `step_out_of_order` |
| LT9 | 同じ receipt を二度 previous に | `receipt_already_used` |
| LT10 | permit を二度完了 | `permit_already_used` |
| LT11 | lease A の receipt を lease B に | `receipt_not_for_run`、B は CLEANUP_ONLY |
| LT12 | `revokeLeaseExecution` の後に S3〜S9 | `lease_execution_revoked`。S10（target あり）と S11 は通る |
| LT13 | CLEANUP_ONLY で、記録と違う VM 名の S10 | `cleanup_target_mismatch` |
| LT14 | S7 の前に S10 | `no_cleanup_target`。S11 は VM なしで通る |
| LT15 | 期限を過ぎた台本の時計 | 実行の段階は `lease_expired` で CLEANUP_ONLY。S10、S11 は通る |
| LT16 | 巻き戻った台本の時計 | `lease_clock_regressed` |
| LT17 | registry を閉じた後（lock なし）に permit | `registry_lock_lost`、RECOVERY_REQUIRED、以後すべて拒否 |
| LT18 | lease、permit、receipt の copy、Proxy、`Object.create`、手作り | `*_not_issued` |
| LT19 | `new` で lease を作る試み（lease module に class の constructor がないこと。export の一覧に class がない） | 作れない |
| LT20 | `markLeaseRecoveryRequired` の後 | どの permit も `lease_recovery_required` |
| LT21 | export の関数の集合が固定（`issueTestRuntimeValidationLease`、`requestLeaseStep`、`completeLeaseStep`、`revokeLeaseExecution`、`markLeaseRecoveryRequired`、`leaseView`、`isTestLease`、`isProductionLease`、`isLeaseReceipt`）。PRODUCTION を作る関数がない | — |
| LT22 | pin した 2 試験、`executeRuntimeValidation` の拒否の列 | 不変 |

**boundary の追加の規則（別の review）:**

| ID | 規則 |
|---|---|
| R-L1 | `runtime-validation-lease.ts` の specifier は `./runtime-validation-authorization.ts`、`./run-registry.ts`、`./host-clock.ts`、`./lima-command.ts` だけ |
| R-L2 | lease を import してよい src は entry だけ（WP6-4 で factory と RV の transport を加える） |
| R-L3 | lease は package の entry の graph にない。index の specifier に lease がない |
| R-L4 | `issueTestRuntimeValidationLease(` を呼ぶ src は entry だけ。`claimRuntimeValidationGrant(` を呼ぶ src は entry だけ |
| R-L5 | `PRODUCTION_LEASES.add(` は src に 0 か所 |
| R-L6 | lease module に `class `、`new `、`process.`、`Date`、`setTimeout`、`node:` がない |
| R-L7 | `requestLeaseStep(`、`completeLeaseStep(` を呼ぶ src は WP6-2 では 0 か所（試験だけ） |
| R-L8 | `WRITING_TESTS` に `test/stage2b-run-lease.test.ts` を加える |

**mutation（実装の後に行う）:**

| ID | 変更 | 検出すべき試験 |
|---|---|---|
| LM1 | admission の消費を外す | LT2 |
| LM2 | I1（grant が CLAIMED）を外す | LT5 |
| LM3 | I4（一つの grant に一つの lease）を外す | LT5 |
| LM4 | 順序の検査を外す | LT7、LT8 |
| LM5 | receipt の使用済みの印を外す | LT9 |
| LM6 | receipt の lease の照合を外す | LT11 |
| LM7 | CLEANUP_ONLY で実行の段階を許す | LT12 |
| LM8 | S10 の target の照合を外す | LT13 |
| LM9 | 期限の検査を外す | LT15 |
| LM10 | lock の喪失で CLEANUP_ONLY にする（RECOVERY_REQUIRED にしない） | LT17 |
| LM11 | lease の handle を class にして export する | LT19、R-L6 |
| LM12 | entry の PRODUCTION の分岐で TEST の lease を出す | LT4（静的）、R-L5 |
| LM13 | lease が entry を import する | R-L1、R-L2 |
| LM14 | `leaseView` が grant を返す | LT1 |

---

## 6. 後の WP との接続（Task 5）

### 6.1 WP6-3（Phase A と PRECHECK）

- lease に依存しない。readiness は backend を受けるが使わない（pin した 65、130 行）。
- 順序: WP6-2 と WP6-3 は互いに独立。WP6-4 は両方を要る。

### 6.2 WP6-4（`DELEGATED`、RV の transport、writer の lease の下の open）

| 接続 | 内容 | 前提 |
|---|---|---|
| factory → lease | `openRuntimeValidationConfigWriter` が S5 の permit を要求する（importer に factory を加える。R-L2） | 新しい循環なし（§3.1） |
| RV の transport → lease | `RvLimaTransport.run` の最初の文で、command ごとに S3〜S10 の permit を確かめる（r4 N-P1-6） | HDR-02、HDR-23 |
| `DELEGATED` と readiness | r4 R4-C8（`realTransport` の食い違い） | HDR-23 |
| 本番の lease | 発行関数を加えるには HDR-33 の決定と N-P1-11 の修正が先 | HDR-33、N-P1-11 |

### 6.3 WP6-5R（RV の registry の authority）

- lease の I6 と、permit の時の registry の検査は、registry の root を `privateDataRoot` と比べない（readiness と違い、`activeRunId` と nonce だけを見る）。HDR-31 で registry の置き場所が `<root>/registry` になっても、lease の規則は変わらない。
- 本番の lease は、`openForRuntimeValidation` で開いた registry だけを受けるようにする（WP6-5R の後）。その時、`instanceof PrivateRunRegistry` は N-P1-11 のため authority の根にできない。

### 6.4 Phase A の GO は到達できない

| 理由 | 場所 |
|---|---|
| `TRUSTED_OPERATION_KEYS` が空 | `runtime-validation-authorization.ts` 34 行 |
| registry と private root の矛盾 | HDR-31（r4 §2.2） |
| HD-0001 は実行を許可していない | `decisions/HD-0001.md` |
| guest Agent と workload が無効 | `AGENT_EXECUTION_ENABLED = false`、HG-WP3-1 |

### 6.5 Policy と pin との関係

| 項目 | 関係 |
|---|---|
| Policy | WP6-2 の変更は `packages/runner-controller/**` の `runtime_validation_entry_code` と `runtime_validation_unit_tests` に入る。Policy の変更は要らない |
| pin した試験 | entry の既存の export と本文は変えない。`beginRuntimeValidationRun` を加えるだけ。pin した試験は変えない |
| HDR-28 | WP6-2 には関係しない（registry は test root） |
| HDR-31 | WP6-2 には関係しない。§6.3 |
| HDR-35（新規） | grant の bindings に `notAfterEpochMs` がない。本番の lease の期限には必要。`runtime-validation-authorization.ts` の変更になり、HDR-22 の path の問いに関わる |

---

## 7. 残る所見

### P0

| ID | 内容 | 対象 |
|---|---|---|
| HDR-31 | registry の置き場所と closed layout の矛盾 | 実行、Phase A |
| 実行に対する P0 | 鍵が空、HD-0001、HDR-18 ほか（r4 §3.2） | 実行 |
| WP6-2 の非実行の実装に対する P0 | **なし** | — |

### P1

| ID | 内容 | 根拠 | 緩和 |
|---|---|---|---|
| **N-P1-11（新規）** | TS の `private constructor` は実行時に何も守らない。authority を持つ class のうち、`AsyncRealLimaTransport`（`REAL_GATED` の instance が作れる。E3）、`RealLimaTransport`、`PrivateRunRegistry`（`checkRoot` を通らない instance）、`PrivateLedgerStore`（`measured-evidence.ts` の `durable_private_ledger` は `instanceof` で判断する）、`DurableOwnershipJournal`、`PrivateVmConfigWriter` が該当する。下流の拒否（B2 の定数、承認済み adapter の空の集合、`PRODUCTION_*_AUTHORIZED` の定数）は保たれているので、今の実行の可能性は増えていない。ただし WP6-1a の T1 / T18 と報告の「`REAL_GATED` を付ける方法はない」は誤りで、`new` を試していなかった | `run-registry.ts` 316 行ほか、E3 | module の中の構築の token（`RuntimeValidationConfigWriter` の `CONSTRUCT` と同じ形）を各 class に入れ、`new` の試験を T1 / T18 に加える。`run-registry.ts`、`private-ledger-store.ts` は Policy の例外の path、`PrivateRunRegistry.open` は B2 の共有の gate なので、`open` の振る舞いを変えない形で別の review を受ける（HDR-36）。**WP6-2 の lease は class の constructor を使わない**（§2.2） |
| N-P1-12（新規） | 葉の lease module は admission の由来を実行時に確かめられない（§2.3） | 構造 | TEST の lease だけを作る。呼び出し元を boundary で固定。PRODUCTION の発行は HDR-33 の後 |
| N-P1-13（新規） | grant の bindings に `notAfterEpochMs` がない | `runtime-validation-authorization.ts` 194〜203 行 | WP6-2 は run の予算（`runBudgetMs`）だけで期限を決める。本番の前に HDR-35 |
| N-P1-4〜N-P1-9 | r4 §3.3 のまま（N-P1-4 は §3 で解消の見込み） | — | — |
| A6 / HDR-29 | lock を失ったら cleanup しない | r3 §4 I4 | lease は RECOVERY_REQUIRED にする（§4） |

### P2

| ID | 内容 |
|---|---|
| P2-L1（新規） | lease の closure は 24 module（`run-registry.ts` 経由）。禁じた module はないが、sensor のためだけに大きい。実装の WP で必要なら registry の検査を entry 側に移す案を比べる |
| P2-L2（新規） | cleanup の猶予（HDR-21）が決まるまで、cleanup の段階に期限がない。WP6-2 では VM が存在しえないので危険はない |
| N-P2-1、N-P2-2、P2-1b-1 | WP6-1a / 1b の報告のまま |

---

## 8. 実装の file の範囲と GO / NO-GO

### 8.1 WP6-2 の実装の範囲（非実行）

| file | 変更 |
|---|---|
| `src/runtime-validation-lease.ts`（新規） | §2 のとおり |
| `src/runtime-validation-entry.ts` | `beginRuntimeValidationRun` と `LEASED_ADMISSIONS` を加えるだけ。既存の関数の本文、export、rule の列は変えない |
| `test/stage2b-run-lease.test.ts`（新規） | LT1〜LT22 |
| `test/boundary.test.ts` | R-L1〜R-L8 |

変えない: authorization、readiness、acceptance、factory、lima-backend、transport、run-registry、private-ledger-store、index、Policy、pin した試験。

### 8.2 推奨

| 対象 | 推奨 | 条件 |
|---|---|---|
| WP6-2 の非実行の実装 | **条件付きの GO** | (1) HDR-33: TEST の lease だけを作り、呼び出し元の固定を静的な規則で行う方式の承認。(2) N-P1-11 の扱いの決定: WP6-2 の前に構築の token を入れる小さな WP（WP6-1c）を行うか、WP6-2 の後に回すか。lease 自身は class を使わないので、WP6-2 はどちらでも成り立つ。(3) boundary の R-L1〜R-L8 の別の review。(4) 受け入れ: Policy と pin の hash が不変、`npm test` 全部 pass、LM1〜LM14 がすべて検出される |
| WP6-1a の報告の訂正 | **要る** | N-P1-11 のため、WP6-1a の「`REAL_GATED` を付ける方法はない」を「関数はないが、`new` で作れる（下流は拒否）」に改める。code の変更は HDR-36 の後 |
| 本番の lease | NO-GO | HDR-33、HDR-35、HDR-36、WP6-5R |
| Phase A の GO、実行 | NO-GO | §6.4 |

### 8.3 新しい Human Decision

| ID | 内容 |
|---|---|
| HDR-33 | 葉の lease module の発行を、TEST だけ、呼び出し元の静的な固定で行うこと。本番の発行の方式は別に決める |
| HDR-35 | grant の bindings に `notAfterEpochMs` を加えること（`runtime-validation-authorization.ts`。HDR-22 の path の問い） |
| HDR-36 | TS の `private constructor` の class に、実行時の構築の token を入れること（WP6-1c。`run-registry.ts`、`private-ledger-store.ts` を含む） |

この作業は文書だけで終える。WP6-2 と WP6-1c の実装は、Human の許可なしに始めない。
