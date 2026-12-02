# Stage 2B WP6-0 authority と Policy の決定の設計（r2・設計だけ・未実装・未実行）

| 項目 | 値 |
|---|---|
| 基準の commit | `6bf59cb71bbf2ffd52c149376a0f6a3290778de2`（WP6-0 r1） |
| Human Decision | HD-0001（`Execution-Authorized: NO`） |
| Policy の SHA-256 | `24366323ad6cbc0e47102ae1cd47e3c1dd281b47b93a8c4e433d5e3bff701755`（変更しない） |
| 実行 | なし。code、Policy、pin した試験は変えていない。VM、Lima、network、guest、workload は実行していない |

この文書は Policy を改訂しない。実行の許可も与えない。既にある Denied の操作を、解釈で Allowed にすることはしない。
「例外が必要」または「Human の決定が必要」と書いた操作は、Policy の改訂と Human の決定があるまで Denied のままである。

## 0. r2 の変更点（独立の review の指摘への対応）

| 指摘 | r1 の問題 | r2 での対応 | 節 |
|---|---|---|---|
| P0-1 first-claim の issuer | 発行の権利を「最初に受け取った module」に与えていた。import の順を制御できる code が先に受け取れる。これも主張に基づく仕組みだった | first-claim をやめた。authority は、署名した Human Authorization から始まる**導出の連鎖**だけで生まれる。任意の object に本番の印を付ける公開関数は作らない。JavaScript の module による閉じ込めの限界を明記した（同じ process の任意の code は防げない） | §2 |
| P0-2 ticket の状態機械 | step の順（`PHASE_B_INSPECT → CONFIG_WRITE → TRANSPORT`）が、Phase B の実際の順（transport が先）と矛盾していた | 7 つの段階に分け、遷移ごとに guard、許す効果、受け取り（receipt）、失敗の動作を書いた。前の段階の receipt だけを次の段階の guard にして、循環をなくした | §3 |
| P0-3 Phase A への到達 | Phase A で GO になると暗に仮定していた | 15 の readiness の項目ごとに依存の表を作った。今の条件では Phase A の GO は**到達できない（UNREACHABLE）**と結論した。権限を与えない `PRECHECK_PASSED` を分けた | §5 |
| P1 失敗と recovery | 失効で、削除の authority まで失う設計だった | 実行の authority と、範囲を限った cleanup の authority を分けた。失敗の段階ごとの表を作った | §4 |
| Policy の解釈 | r1 の C2 は、例外の文言の解釈で RV 専用の authority を許す、と推奨していた | 解釈で Allowed にしない。Human の明示の決定が必要、に改めた | §6 |

## 1. Human Review の方針（2026-11-10、設計だけを承認）

1. Phase A と Phase B を分ける。
2. B2 の共有の gate を有効にせず、RV 専用の authority を作る。
3. B2 の実行の定数と、信頼する鍵は変えない。
4. `real_os_primitive_release` は、明示の承認まで Denied として扱う。
5. guest への道具と runtime の install は、明示の承認まで Denied として扱う。
6. 外側の Lima VM の network が分離されているとは仮定しない。
7. 生の evidence の保存は、summary の生成と sharing から分けて設計する。
8. pin した試験の変更は、Human の明示の許可まで延期する。
9. L5（実行の承認）と L6（人間による物理的な実行）を分けたままにする。

## 2. Authority の構成（修正版）

### 2.1 信頼のモデルと、JavaScript の閉じ込めの限界

**守れるもの（同じ process の、review 済みの code の中で）:**
- **data の偽造:** API の境界で渡される object の偽造を検出できる。spread のコピー、`Object.create`、Proxy、JSON の往復、別の realm の
  object は、module の中の `WeakMap` にも class の private field（`#brand in x`）にも入らないので、authority を持たない。
- **順序の飛ばし:** review 済みの code が、手順を飛ばしたり順を入れ替えたりすることを防げる。次の段階の関数は、前の段階が発行した
  receipt を要求するからである。
- **誤った使い方:** 同じ capability の二度目の使用、別の run への流用、TEST と PRODUCTION の混同。

**守れないもの（同じ process で任意の code が動く場合）:**
1. 組み込みの object の書き換え（`WeakMap.prototype.has`、`Object.freeze`、`Function.prototype.call` など）。module の読み込みより前でも後でもできる。
2. 起動時の注入: `--import`、`--require`、`--loader`、`NODE_OPTIONS`、`module.register` の hook、inspector。
3. file の書き換え: 読み込みの前に source を変え、読み込みの後に戻すこと（integrity manifest は disk を見るので、読み込んだ code ではない）。
4. **authority を通らない直接の操作:**
   - `node:child_process` で `limactl` を直接起動すること。
   - private root の file を直接読み書きすること。

   4 だけでも、module の中の authority はすべて意味を失う。

**したがって、この構成の安全は次の前提に依存する（code では証明しない）:**
- **T1（code の同一性）:** Controller の process で動く code は、Human が署名した eim-v2 の manifest が束縛する repository の code と、
  pin した Node.js だけ。
- **T2（起動の環境）:** Human が、決めた argv の `node` で、注入の flag と `NODE_OPTIONS` なしに起動する（L6）。
  - launcher は起動時に `process.execArgv` と `NODE_OPTIONS` が空であることを確かめ、空でなければ REFUSED にする。
  - ただしこれは事故を防ぐための検査で、保証ではない。
- **T3（同じ user）:** 同じ macOS user の他の process は信頼の外にある。その改ざんは、事後の照合（identity、digest、list）で検出するだけで、防げない（HP-03-a と同じ種類の前提）。

**結論:** 今の構成（一つの Node.js の process）では、同じ process の任意の code に対する、実行時に強制される境界は作れない。
この文書の authority は、data の偽造と、review 済みの code の誤りに対する境界である。それより強い境界には別の構成が要る（§2.7）。
この限界は HDR-18 として Human の受け入れを求める。

### 2.2 原則

1. **導出だけで authority を作る。** すべての本番 authority は、次の連鎖のどこかで、前の段階の本物の object からだけ作られる。
   - Ed25519 の署名（code に pin した公開鍵）→ grant → Phase A の GO → production admission → run lease → 各段階の receipt。
   - 呼び出し元が誰かは問わない。正しい前の object を持っていることだけを問う。
   - 連鎖の根は Human の署名で、その検査は `TRUSTED_OPERATION_KEYS`（今は空）と、本番の認可の有効化（今は常に `operation_not_enabled`）に依存する。
2. **印を付ける公開関数を作らない。** 引数の任意の object に本番の印を付ける関数は、export しない。
   - 今の `recordApprovedConfigWriter`、`recordTransportAuthority(…, 'REAL_GATED')`、`markProductionOrchestratorCapabilities` は、この原則に反する。WP6-1 で取り除く。
3. **authority を持つ object は、持ち主の module が自分で作る。**
   - class の constructor は、module の中だけの token（export しない `Symbol`）を要求する。
   - 本物かどうかは `#brand in x` で確かめる。
   - module の外から `new` しても、token がないので失敗する。
4. **弱める操作は公開してよく、強める操作は公開しない。**
   - 失効、cleanup だけへの縮小、段階の消費は、持っている authority を減らすだけなので、公開の関数でよい。
   - authority を増やす関数（印を付ける、状態を戻す）は作らない。
5. **TEST と PRODUCTION を分ける。**
   - どの module も、本番の経路と試験の経路を、module の中の一つの関数の引数（`origin`）で分ける。
   - 本番の公開関数は `PRODUCTION` を渡す前に、本番の前提をすべて検査する。試験の公開関数（`src/testing/` から使う）は常に `TEST` を渡す。
   - 本番の検査は `PRODUCTION` の object だけを受ける。TEST を PRODUCTION に移す関数は作らない。今ある `admit(input, rootCheck, production)` と同じ形にする。
6. **本番の発行の経路は、別に承認されるまで無効にする。**
   - `RUNTIME_VALIDATION_ENTRY_ENABLED = false`。
   - 本番の認可は `operation_not_enabled`。
   - `TRUSTED_OPERATION_KEYS` は空、`APPROVED_PROCESS_ADAPTERS` は空。
   - どれか一つでもそのままなら、連鎖の根が作れない。

### 2.3 module の層と依存の規則

| 層 | module | 持つ authority | import してよいもの |
|---|---|---|---|
| L0 | `canonical-digest`、`lima-command`、`host-clock`、`host-clock-source`、`runtime-validation-authorization`（grant）、`code-integrity`、`lima-host-checks` | grant（`ISSUED_GRANTS`）、時計の reading | L0 だけ |
| L1 | `runtime-validation-readiness`（Phase A） | VERIFIER の evidence | L0 だけ。**`lima-backend` を import しない**（今は import している。WP6-3 で外す） |
| L2 | `runtime-validation-entry` | production admission、**run lease**（新規） | L0、L1、`runtime-validation-acceptance` |
| L3 | transport の RV の factory、config writer、guest channel、collector | 各段階の receipt | L0、L2、下位の L3（順序は §3 の段階の順と同じ） |
| L4 | `lima-backend` | なし（L3 の receipt を確かめるだけ） | L0、L3 |
| L5 | 新しい `runtime-validation-run`（本番の流れ） | なし（lease と receipt を順に使うだけ） | すべて |

依存の規則:
- 新しい import の循環を作らない。そのために、`runtime-validation-entry` から `lima-backend` への import（`checkVmCreationBinding`）を
  L5 に移す（WP6-2）。
- **残る循環（既にあるもの）:** `runtime-validation-entry` と `runtime-validation-acceptance` は、互いを import している。
  - pin した試験が `acceptRuntimeValidation` を entry から import するので、今は外せない。
  - record の issuer（§2.5）は acceptance にあり、collector（L3）の receipt を確かめる。そのため、entry → acceptance → L3 → entry の
    呼び出しの時の循環が一つ増える。
  - どれも module の評価の時には相手の値を使わない（呼び出しの時だけ使う）ことを、静的な試験で固定する。
  - pin を更新するとき（WP6-10）に、`acceptRuntimeValidation` を移して循環を外すかを Human が決める（HDR-17）。

### 2.4 信頼する本番の入口と、authority の初期化の経路

**入口:** 新しい `packages/runner-controller/src/runtime-validation-run.ts` の `runRuntimeValidation(input)`。
- 人間は、新しい launcher（src の外の固定の file。`process.argv` を読む唯一の file）を `node` で起動する（L6）。
- launcher は envelope の file、private root、Lima home の path だけを受け、`runRuntimeValidation` を一度だけ呼ぶ。
- launcher の置き場所と、boundary の規則の変更（`process.` の許可）は、Human が決める（HDR-17）。

**`executeRuntimeValidation`（entry）:** pin した試験が、今の REFUSED の rule の列を固定している。r2 では変えない。
- 本番の入口は `runRuntimeValidation` とし、`executeRuntimeValidation` は拒否のままにする。
- これを恒久にするか、WP6-10 で pin の更新と一緒に入口へ委譲するかを、Human が決める（HDR-17）。

**初期化の経路**（どの段階も、前の段階の本物の object だけを入力にする）:
1. `RUNTIME_VALIDATION_ENTRY_ENABLED` が false なら、何もせずに REFUSED（今の rule の列）。
2. `readProductionHostClock()` で R1 を読む（process に一つの adapter。WP1a）。
3. private root の `PrivateRunRegistry` を開いて保持する（例外の範囲の module）。
4. 本番の `authorizeRuntimeValidation(envelope, …)` が grant を返す（署名、鍵、scope、期間、nonce の durable な消費、`beginRun`）。
5. Phase A: `collectPreflightEvidence` が VERIFIER の evidence を出し、`evaluateReadiness` が GO を返す。
6. `admitRuntimeValidation(ctx)` が production admission を返す（root の検査、grant の claim）。
7. `beginRuntimeValidationRun(admission)`（entry、新規）が run lease を返す。admission を消費するので、同じ admission から二つ目の lease は出ない。
8. lease と receipt を順に使う（§3）。

連鎖の外から authority を得る方法はない。偽の grant、admission、lease、receipt は、どの段階でも本物の集合に入っていないので拒否される。
ただし §2.1 の T1〜T3 が成り立つ場合に限る。

### 2.5 本番 authority ごとの設計

| authority | 持ち主の module | 作る関数（公開） | 前提として要る本物の object | identity | 寿命・失効・一度だけの使用 | TEST の経路 |
|---|---|---|---|---|---|---|
| run lease | `runtime-validation-entry` | `beginRuntimeValidationRun(admission)` | production admission（未消費） | entry の中だけの class、token、`#brand` | 状態は `EXECUTION → CLEANUP_ONLY → CLOSED` の一方向。段階は一度ずつ使う（`useRunStep(lease, step)`）。`revokeExecution(lease)` と `close(lease)` は弱める操作なので公開 | `beginRuntimeValidationRunForTests(testAdmission)`（src/testing）。TEST の lease になる |
| 承認済みの config writer | `runtime-validation-config-writer`（`APPROVED` の集合もここに移す） | `openRuntimeValidationConfigWriter(lease, inspectionReceipt)` | EXECUTION の lease と、同じ lease の Lima の検査の receipt | writer の class の `#brand` | 一つの lease に一つの writer。書けるのは束縛した構成の 1 file を一度だけ。VM の作成の受け取りが出た時、または lease が EXECUTION でなくなった時に失効する | 今の `recordTestConfigWriter` の writer（TEST） |
| REAL_GATED（RV）の transport | `async-process-transport` | `AsyncRealLimaTransport.fromRunLease(adapter, context, lease)` | EXECUTION の lease、承認済みの OS adapter（D4 の承認まで存在しない）、lease の LIMA_HOME と同じ context | transport の class の private constructor の token と `#authority` | 一つの lease に一つ。使える Lima の操作は lease の状態で決まる（EXECUTION: version、list、create、start。CLEANUP_ONLY: list と、記録した VM の delete だけ）。CLOSED で失効する | `withTestAdapter`（REAL_WITH_TEST_ADAPTER）と、test の transport（TEST_DOUBLE） |
| 本番の orchestrator | `runtime-validation-run`（L5） | なし（`runRuntimeValidation` の中の固定の流れ） | lease | — | B2 の `markProductionOrchestratorCapabilities` は export をやめる（WP6-1）。RV は B2 の async orchestrator を使わない（measured の経路を通らないため） | 試験は fake の adapter と TEST の lease で同じ流れを通す |
| 本番の guest transport（guest channel） | 新しい `runtime-validation-guest-channel`（本番の guest の集合もここ） | `openGuestChannel(lease, observedConfigReceipt, transport)` | EXECUTION の lease、構成の照合の receipt、同じ lease の RV の transport、D4 と D5 の承認 | channel の class の `#brand` | 決まった command の列を順に一度ずつ。cleanup-unit の後、または lease が EXECUTION でなくなった時に失効する | `registerTestRuntimeValidationGuest`（TEST_DOUBLE） |
| 本番の execution record の issuer | `runtime-validation-acceptance`（`PRODUCTION_RECORDS`） | `issueProductionExecutionRecord(closeReceipt, evidenceReceipts)` | 同じ lease の CLOSE の receipt と、collector の receipt（§7） | record の object（凍結）と WeakSet | 一つの lease に一つの record（成功の run でも失敗の run でも）。acceptance は一度だけ判定する | 今の `issueTestExecutionRecordForTests` |

この表の「作る関数」は、どれも公開してよい。どれも、前の段階の本物の object を持っていなければ何も作れないからである。

### 2.6 別に承認されるまで無効のままにするもの

| 経路 | 無効にしている定数・状態 | 有効にする条件 |
|---|---|---|
| 入口 | `RUNTIME_VALIDATION_ENTRY_ENABLED = false` | L3 の review（WP6-10） |
| 本番の認可 | `authorizeRuntimeValidation` が常に `operation_not_enabled` を加える | 同上（HDR-19） |
| 連鎖の根の鍵 | `TRUSTED_OPERATION_KEYS` が空 | WP1b（run の直前） |
| OS の adapter | `APPROVED_PROCESS_ADAPTERS` が空。加える code はない | HDR-03 の Policy の決定 |
| guest への配置 | channel が install と provision の command を作らない | HDR-04 の Policy の決定 |
| B2 | `REAL_EXECUTION_ENABLED`、`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED`、`TRUSTED_HUMAN_AUTHORIZATION_KEYS` | 変えない（D3） |

### 2.7 より強い境界の選択肢（実装しない。記録だけ）

- 実行の部分を、別の小さな OS の process に分ける。その process は、署名した grant と固定の入力だけを受ける。
  - これで、Controller の他の code から、実行の process の memory の中の authority は分離できる。
  - それでも同じ user の権限なので、T3 は残る。
- 別の macOS user か sandbox で動かす。user の作成と sandbox の設定は、Policy と環境の変更になる。
- どちらも、この Stage の範囲を超える。必要なら、Human が新しい Stage の判断として扱う。

## 3. 正常な状態遷移（修正版）

**用語:**
- **lease の状態:** `EXECUTION`（実行も cleanup もできる）、`CLEANUP_ONLY`（記録した VM の削除、確認の listing、閉じることだけ）、
  `CLOSED`。状態は一方向で、戻らない。
- **receipt:** 段階を持つ module が、その段階の効果を観測した後にだけ作る object。次の段階は、前の段階の receipt を要求する。

| # | 段階 | guard（すべて満たすこと） | 許す効果 | 出すもの | 失敗のとき |
|---|---|---|---|---|---|
| S1 | authority の取得 | 入口の定数が true。launcher の環境の検査（T2）。R1 が registry の high-water より新しいこと。鍵、scope、期間、署名、nonce が未使用であること | registry への追記（nonce の消費、時計の記録、`RUN_REGISTERED_AT`）。run の directory と ledger を開く（`beginRun`） | grant | REFUSED。署名の検査で失敗した場合、nonce は消費しない（今の規則）。`beginRun` の後の失敗は F2 へ |
| S2 | 前提（Phase A と admission） | Phase A の 15 項目が VERIFIED で GO。grant と evidence の run が同じ。実際の `checkPrivateRuntimeRoot` に rule がないこと。grant が claim されていないこと | なし（読み取りだけ）。grant の claim は memory の中 | production admission、lease（EXECUTION） | REFUSED（NO-GO）。F2 |
| S3 | transport の作成 | lease が EXECUTION で S3 が未使用。OS の adapter が承認済み（D4）。context の LIMA_HOME が admission の値と同じ。R2 で grant の notAfter と budget を再検査 | なし（object を作るだけ） | RV の transport、transport の receipt | F3 |
| S4 | 読み取りだけの Lima の検査 | transport の receipt。R3a で時間を再検査 | `limactl --version`、`limactl list --json`（例外の範囲の、GO の後の呼び出し） | 検査の receipt（version 2.2.1、LIMA_HOME に instance がないこと） | F4 |
| S5 | config writer の取得 | 検査の receipt。lease が EXECUTION。root の再検査 | writer を open する（本番の mode の reconcile は読み取りだけで、何も消さない） | writer、writer の receipt | F5 |
| S6 | 構成の公開 | writer の receipt。binding の digest が admission の `vmConfigDigest` と同じ | 構成の 1 file を書く（O_EXCL、hard link で公開）。read-back | 公開の receipt（digest、file の identity） | F6 |
| S7 | VM の作成 | 公開の receipt。`createTrialVm` による read-back の再検査。R3b で時間を再検査。ledger に CREATE の intent を durable に書いた後 | `limactl create`。その後、instance の directory と `lima.yaml` を読む（§7） | 作成の receipt。**この時点から cleanup の対象が一つの VM 名に決まる** | F7 |
| S8 | VM の起動と構成の照合 | 作成の receipt。`lima.yaml` の digest の一致 | `limactl start`。list の構成の field を承認値と照合する。base disk を照合する | 構成の照合の receipt | F8 |
| S9 | guest の操作 | 構成の照合の receipt。D4 と D5 の承認。R3c で時間を再検査 | guest channel を開き、決めた command の列を行う（copy-in、install、provision、Agent の 5 つの操作） | guest の receipt（生の応答、challenge の照合） | F9 |
| S10 | VM の削除 | lease が EXECUTION か CLEANUP_ONLY で、対象は作成の receipt の VM 名だけ | `limactl delete`、確認の list、instance の directory がないことの確認 | 削除の receipt（4 つの確認） | F10 |
| S11 | ledger と registry を閉じる | 削除の receipt（VM を作った場合）、または「VM なし」の receipt | ledger を閉じる（cleaned、または refused-before-VM）。registry の `closeRun`。開き直して `audit()` | CLOSE の receipt（`ledgerDigest`、seq） | F11 |
| S12 | evidence と record | CLOSE の receipt と collector の receipt | memory の中で record を一度だけ発行し、acceptance を一度だけ判定し、summary を作る（書かない。HDR-06、HG-WP5-1） | record、acceptance、summary | F12 |

**循環がないこと:** 各段階の guard は、それより前の段階の receipt だけを要求する。順は S3（transport）→ S4（検査）→ S5（writer）
→ S6（公開）→ S7（作成）。r1 の誤り（検査より前に writer を取り、検査を transport より前に置いていた）は直した。

**S2 の後の lease の状態:**
- S3〜S9 は EXECUTION でだけ進める。
- どれかが失敗すると、`revokeExecution(lease)` で CLEANUP_ONLY に縮める。
- S10 と S11 は、EXECUTION でも CLEANUP_ONLY でも進める。
- S11 が終わると CLOSED になる。

## 4. 失敗と recovery の状態機械（P1）

**原則:**
1. どの失敗でも、まず実行の authority を失効させる（CLEANUP_ONLY）。cleanup の authority は、S11 が終わるか `RECOVERY_REQUIRED` を
   返すまで失効させない。
2. cleanup の authority の範囲は、この run の ledger に記録した一つの VM 名の delete と、確認の list と、ledger と registry を閉じることだけ。
   - 記録していない VM には触れない。
   - 構成の file も、owned の記録も消さない（evidence として残す）。
3. cleanup は、grant の notAfter を過ぎても行ってよい。ただし、上限の時間を別に決める（cleanup の猶予。HDR-21）。
4. cleanup を終えられなければ、証拠を残して `RECOVERY_REQUIRED` を返す。
   - registry の run は閉じないので、`audit()` は空にならず、次の readiness の `nonce_registry` は NOT_VERIFIED になる。
   - そのため新しい run は始まらない。

| ID | 失敗した段階 | 検出 | 実行の authority | cleanup の authority | 行うこと | 残す evidence | 結果 |
|---|---|---|---|---|---|---|---|
| F2 | S1 の `beginRun` の後、または S2 | 認可の rule、NO-GO、root の rule、claim の失敗 | なし（lease を作らない） | 不要（VM なし） | ledger に「VM の前に拒否」を書き、registry の run を閉じる | 拒否の rule の列 | `REFUSED_BEFORE_EXECUTION` |
| F3 | transport の準備 | adapter が承認されていない、context の不一致、時間の超過 | 失効 | VM はない。閉じることだけ | S11（VM なし） | rule | `FAILED_NO_VM` |
| F4 | Lima の検査 | version の不一致、list の失敗、LIMA_HOME に instance がある | 失効 | VM を作っていない。**既にある instance は自分のものではないので消さない** | S11（VM なし）。instance があった場合は閉じずに止める | list の結果の digest、rule | 不一致と失敗: `FAILED_NO_VM`。既存の instance: `RECOVERY_REQUIRED` |
| F5 | config writer の取得 | reconcile が残り（tmp、intent）を見つけた。root の rule | 失効 | VM なし | 消さずに止める | 残りの一覧（名前と identity） | 残り: `RECOVERY_REQUIRED`。その他: `FAILED_NO_VM` |
| F6 | 構成の公開 | 書き込みの失敗、read-back の不一致 | 失効 | VM なし。file は消さない | S11（VM なし）。writer の owned の記録が解決していなければ止める | writer の step の記録 | `FAILED_NO_VM` または `RECOVERY_REQUIRED` |
| F7 | VM の作成 | create の exit が 0 でない、timeout、取り消し、instance の directory や `lima.yaml` の不一致 | 失効 | **あり**（CREATE の intent の VM 名） | 記録した VM 名で S10 を行う（作られていなくても、確認の list で無いことを確かめる） | create の結果、list | 削除を確認: `FAILED_CLEANED`。確認できない: `RECOVERY_REQUIRED` |
| F8 | VM の起動、構成の照合 | start の失敗、list の構成の不一致、base disk の不一致 | 失効 | あり | S10 | 照合の失敗の field の名前、digest | `FAILED_CLEANED` または `RECOVERY_REQUIRED` |
| F9 | guest の操作 | 承認がない（D4、D5）、challenge の不一致、Agent の失敗、時間の超過 | 失効。channel も失効 | あり | channel を閉じ、S10 | 生の応答（memory。HDR-06 の (b) なら raw） | `FAILED_CLEANED` または `RECOVERY_REQUIRED` |
| F10 | VM の削除 | delete の失敗、4 つの確認のどれかがない | — | あり（再試行は決めた回数だけ） | 決めた回数だけ再試行し、だめなら止める | delete と list の結果 | `RECOVERY_REQUIRED` |
| F11 | ledger と registry を閉じる | `closeRun` の失敗、`audit()` が空でない | — | 閉じることの再試行だけ | 再試行の後に止める | ledger の digest、audit の結果 | `RECOVERY_REQUIRED` |
| F12 | evidence の収集と record | collector の receipt が欠ける、record の発行の失敗 | — | 不要（S11 は済み） | record を発行しない。acceptance は NOT_ACCEPTED で、未観測の項目は NOT_RUN | 集めた receipt の一覧 | `FAILED_CLEANED_EVIDENCE_INCOMPLETE` |

**process が落ちた後の recovery:**
- memory の lease は失われる。recovery は、Human が起動する別の recovery の入口で行う。
- recovery の authority は、registry の閉じていない run の durable な記録（`openRunForRecovery`）と、ledger の replay が示す記録した VM 名
  からだけ導く。新しい grant は使わない。
- 行えるのは、記録した VM の delete、確認、ledger と registry の `recordRecovery` だけで、実行の段階には進まない。
- この recovery での Lima の呼び出しが、Policy の「only after evaluateReadiness returned GO」の範囲に入るかは、決まっていない。
  GO はその run で一度出ているが、recovery の process では出ていない。Human の決定が要る（HDR-16）。決まるまで、recovery の入口は作らない。

## 5. Phase A への到達の証明（P0-3）

### 5.1 readiness の項目ごとの依存

「今の値」は、今の repository で `collectPreflightEvidence` が返す値（既存の試験と roadmap の記録による。この作業では実行していない）。

| # | 項目 | 今の実装の条件 | 今の値 | Phase A の検査の規則 | 必要な変更 | pin した試験との衝突 | Policy の承認 | 最も早い WP |
|---|---|---|---|---|---|---|---|---|
| 1 | policy_identity | 発行された grant の eim-v2 の digest が、今の repository の manifest と一致。Policy の内容の hash と basis | NOT_VERIFIED（本番の grant がない） | 同じ | なし | なし | 不要 | 本番の grant が作れた後（WP1b と WP6-10） |
| 2 | human_authorization | 発行され、claim されていない grant | NOT_VERIFIED | 同じ | なし | なし | 不要 | 同上。本番の `authorizeRuntimeValidation` は常に `operation_not_enabled` を加える（HDR-19） |
| 3 | trusted_key | `TRUSTED_OPERATION_KEYS` に 1 つの鍵。scope と期間。grant を検証した anchor | NOT_VERIFIED（空） | 同じ | 鍵の登録 | **あり**（127 行の basis `TRUSTED_OPERATION_KEYS is empty`） | 例外は既にある（`trusted_human_key_enablement`） | WP1b（WP6-10 の後、run の直前） |
| 4 | trusted_clock | `HOST_CLOCK_SOURCE_BOUND`、`TRUSTED_CLOCK_AVAILABLE`、grant の reading が production の reading | NOT_VERIFIED（本番の grant がない。source は bind 済み） | 同じ | なし | なし（129 行は NOT_VERIFIED を期待するが、test の grant での値） | 不要 | 本番の grant の後 |
| 5 | nonce_registry | 署名した root の保持した registry、clock の初期化、nonce の消費、`audit()` が空 | NOT_VERIFIED | 同じ | なし（本番の root への書き込みは例外の範囲の 3 つの module） | なし | 例外は既にある | 本番の grant の後。L4 の registry の初期化 |
| 6 | node_archive | Human が取得した archive の offline の照合 | NOT_VERIFIED（archive の照合がない） | 同じ | なし | なし（72 行は NOT_VERIFIED を期待） | 不要 | L4（Human の準備） |
| 7 | lima_binary | `REAL_GATED` の backend と RUN preflight の PASS、CLI の再検査 | NOT_VERIFIED（backend がない） | `limactlPath` の file の検査と、pin した Lima 2.2.1 の binary の SHA-256。Lima は呼ばない | verifier の変更、pin の値の追加 | Lima の context がない場合に basis `no Lima backend` を保てば、衝突しない（130 行） | 不要（file の読み取り）。pin の値は HDR-07 | WP6-3 |
| 8 | guest_image | 同上の backend と、image の SHA-256（pin と署名値） | NOT_VERIFIED | image の file の検査と SHA-256（pin と署名値） | verifier の変更 | 同上（130 行） | 不要 | WP6-3（署名値は本番の grant の後） |
| 9 | private_root | 署名した root の `checkPrivateRuntimeRoot` | NOT_VERIFIED | 同じ | なし | なし（132 行の正規表現は保つ） | 不要 | 本番の grant の後と L4 |
| 10 | lima_home | root の検査の Lima home の部分と、backend の LIMA_HOME の一致 | NOT_VERIFIED | Lima home の path の検査と、instance の directory がないこと（file system） | verifier の変更 | なし（pin した試験はこの basis を見ない） | 不要 | WP6-3 |
| 11 | vm_limit | code の上限（1 VM、1 trial）と RUN preflight | NOT_VERIFIED | code の上限と、LIMA_HOME に instance の directory がないこと | verifier の変更 | basis `no Lima backend` を保てば衝突しない（130 行） | 不要 | WP6-3 |
| 12 | resource_controls_available | Agent の digest が署名値。`AGENT_EXECUTION_ENABLED = true`。`CANDIDATE_REQUESTS_ACCEPTED = false` | NOT_VERIFIED（Agent が無効） | 同じ | Agent の有効化 | **あり**（132 行の basis `AGENT_EXECUTION_ENABLED false`） | `guest_agent_runtime_validation_enablement` は Allowed。有効化は HG-WP4-1 | WP6-10 |
| 13 | network_isolation_configured | 束縛した構成、実 transport、APPROVED の writer | NOT_VERIFIED | 描画した構成が分離の行を持ち、束縛した digest に再描画できること（書かない）。writer と transport は Phase B へ | verifier の変更 | なし（pin した試験はこの項目を見ない） | 不要 | WP6-3 |
| 14 | workload_identity | `RUNTIME_VALIDATION_WORKLOAD_FILE` の digest が署名値 | NOT_VERIFIED（file がない） | 同じ | workload の束縛（file の配置、または readiness の path の変更） | **あり**（133 行の basis `workload_absent_or_linked`） | workload の作成は Allowed。pin の変更は HDR-08 | WP6-10 |
| 15 | evidence_collection_ready | `EVIDENCE_WRITER_AVAILABLE` | NOT_VERIFIED（false） | 同じ | writer の実装と定数の変更 | なし（`stage2b-final-gate.test.ts` が false を期待するが、pin していない） | sanitized summary は Allowed。raw の保存は HDR-06 | WP5b |

### 5.2 指定された条件での判定

条件: B2 の gate は false のまま、Agent の実行は false、evidence writer は false、workload は readiness の path の外、本番の信頼する鍵は未登録。

| 条件 | NOT_VERIFIED になる項目 | 理由 |
|---|---|---|
| B2 の gate が false | 今の実装では 7、8、11、13（`REAL_GATED` が作れない）。WP6-3 の後はなし | Phase A は transport を使わない |
| Agent の実行が false | 12 | verifier が `AGENT_EXECUTION_ENABLED = true` の行を要求する |
| evidence writer が false | 15 | verifier が定数を見る |
| workload が path の外 | 14 | file がない |
| 鍵が未登録 | 3。さらに本番の grant が作れないので 1、2、4、5、9、および 8 と 12 と 14 の署名値の照合 | 連鎖の根がない |

**結論:** 上の条件では、**Phase A の GO は到達できない（UNREACHABLE）**。
- WP6-3 の後でも、条件の一つ一つが、それだけで GO を妨げる（12、14、15 のどれか一つが NOT_VERIFIED なら NO-GO）。
- readiness の条件を緩めたり迂回したりして GO にすることはしない。

GO に到達するのは、次がすべてそろった後だけである。
- WP6-3（Phase A の verifier）。
- WP5b（writer）。
- WP6-10（Agent の有効化、workload の束縛、pin の更新、本番の認可の有効化）。
- WP1b（鍵）。
- L4（archive、image、root、registry の初期化）。
- L5（その run の署名）。

### 5.3 PRECHECK_PASSED（権限を与えない、host だけの事前確認）

- **目的:** Human が L4 の準備（archive、Lima、image、root、Lima home）を、grant なしに確かめられるようにする。
- **関数:** WP6-3 で `precheckRuntimeValidationHost(ctx)`（新規）を作る。対象の項目は 6、7、8（pin の値だけ）、10、11、13。
  private root の候補の path は operator が与える（署名値ではない）。
- **結果:** `PRECHECK_PASSED` または `PRECHECK_FAILED` と、項目ごとの basis。
- **権限を与えない:**
  - 結果は発行された evidence ではない（`ISSUED_EVIDENCE` に入らない）。
  - `evaluateReadiness` と admission は、この結果を受けない。
  - GO でも、実行の許可でもない。
- **行わないこと:**
  - Lima を呼ばない。何も書かない。
  - Kiro は、実際の private root や Lima home に対してこの関数を動かさない。試験は OS の一時 directory だけを使う。

## 6. Policy の決定の表（修正版）

| ID | 問題 | 今の Policy の規則 | 提案する操作 | 判定 | 最小の例外（案） | Human の承認 | 静的・非実行の試験 | 失敗のときの動作 |
|---|---|---|---|---|---|---|---|---|
| C1 | GO の前の Lima の呼び出し | 実行の例外は「only after evaluateReadiness returned GO」 | Phase A は Lima を呼ばない。version と list は S4（GO の後） | GO の後の呼び出しは、既にある例外の範囲 | 不要 | HDR-01（分割の承認） | Phase A の module が transport、process、`lima-backend` を import しないこと。pin が変わらないこと | Phase A の NO-GO では何もしない。S4 の失敗は F4 |
| C2 | RV 専用の REAL_GATED の authority | `runtime_validation_gate_wiring` の文言は「wiring the existing B2 gates, OS adapter and capability」 | B2 の gate を変えず、lease から RV の transport を作る | **Allowed とは言えない**（文言は既存の B2 gate の配線を書いており、別の authority を作ることを明記していない） | 例: 「or an RV-specific authority derived from the RUNTIME_VALIDATION_1VM admission that leaves the B2 gates, constants and keys unchanged」 | HDR-02（Policy の改訂、または文言の明確化の決定） | B2 の 3 つの定数と鍵の文字列が変わらないこと。B2 Smoke と CANDIDATE_RUN の拒否（pin した refusal の試験） | 決定がない間、`fromRunLease` は作らない（WP6-4 は止める） |
| C3 | OS の primitive | `real_os_primitive_release` は例外なしの Denied | 隔離した primitive を、RV の入口の内部で承認済みの adapter として使う | Denied | 例: 「Only using the isolated OS process binding as the approved adapter inside the RUNTIME_VALIDATION_1VM run, never exported from the package entry」 | HDR-03 | 承認がない間、`APPROVED_PROCESS_ADAPTERS` に加える code がないこと | `fromRunLease` は必ず拒否する |
| C4 | guest への runtime と Agent の配置 | `guest_image_or_tool_installation` は例外なしの Denied | pin した Node.js の archive と、digest で束縛した Agent を `/opt/phantom` に置く | Denied | 例: 「Only placing the pinned Node.js archive (SHA-256 checked in the guest) and the digest-bound guest Agent under /opt/phantom in the fresh RUNTIME_VALIDATION_1VM VM; no package manager, no image change」 | HDR-04 | 承認がない間、install と provision の command を作らないこと | channel は copy-in の前に止まる（F9） |
| C5 | 外側の VM の network | `network_access`、`guest_network_enablement` は例外なし。例外の文言は unit の中だけを書く | 分離を仮定しない | 決まっていない（Denied の解釈を変えない） | (a) 外側の VM の通信を止めて検証する設計。(b) Policy の文言の明確化 | HDR-05 | evidence と summary が外側の VM の分離を主張しないこと | 決定がない間、実行しない |
| C6 | 生の evidence の保存 | `production_private_ledger_write` の例外は 3 つの module だけ | (a) memory だけ。(b) `raw/<runId>/` に書く | (a) は Allowed。(b) は Denied | (b) の例: 「Only the raw RUNTIME_VALIDATION_1VM evidence files of one run under <private root>/raw/<runId>/, append-only, owner-only, never in the repository, never read by Kiro」 | HDR-06 | (a): writer の code がないこと | (b) で書けなければ F12 |
| C7 | measured evidence | `measured_*`、`real_os_verified_evidence_*` は例外なし | RV は B2 の measured の経路を使わない | Allowed（使わない） | 不要 | 設計の review | RV の module が `measured-evidence`、`verifyPostRunBinding`、smoke の evidence class を import しないこと | — |
| C8 | pin した試験 | check.test.mjs で hash を固定 | WP6-1〜WP6-9 は触れない。WP6-10 で更新 | Human の明示の許可が要る | Policy の tooling の変更として別の決定 | HDR-08 | 各 WP で 2 つの hash が変わらないこと | 衝突が見つかったら、その WP を止める |
| C9 | 印を付ける公開関数 | — | WP6-1 で取り除く | code の変更（`runtime_validation_gate_wiring`、`runtime_validation_unit_tests` の範囲の code） | 不要 | L2。boundary の規則の変更は別の review | §8 の WP6-1 の試験 | 偽の object は authority を持たない |
| C10 | Agent の有効化 | `guest_agent_runtime_validation_enablement` は Allowed（guest-agent の path） | `AGENT_EXECUTION_ENABLED = true` | Allowed。ただし pin した試験と衝突する | 不要 | HDR-08、HDR-09 | 有効化の後も Candidate の request を拒否すること | — |
| C11 | 本番の reconcile の削除 | ledger は「never deleted or rewritten by the Runner」 | 本番の mode の reconcile は消さない | Allowed | 不要 | HDR-10 | 本番の mode で `unlink` しないこと | F5 |
| C12 | recovery の Lima の呼び出し | 実行の例外は「only after evaluateReadiness returned GO」 | 落ちた run の、記録した VM の delete と確認 | **決まっていない**（recovery の process では GO は出ていない） | 例: 「and, for a registered RUNTIME_VALIDATION_1VM run that did not close, only deleting and confirming the VM recorded in its ledger, started by a human」 | HDR-16 | recovery の入口が delete と list 以外を作らないこと | 決定がない間、recovery の入口は作らない。人間が手で確認する |
| C13 | cleanup の時間 | 単一使用の authorization、budget 900000 ms | notAfter と budget を過ぎた後も、記録した VM の cleanup を続ける | 決まっていない | cleanup の猶予の上限を Human が決める | HDR-21 | 台本の clock で、猶予の内と外の動作 | 猶予を過ぎたら `RECOVERY_REQUIRED` |
| C14 | 入口と launcher | boundary の規則（`process.` は隔離した module だけ） | src の外の launcher が `process.argv` を読む | code と boundary の規則の変更 | 不要（ただし boundary の規則の変更は別の review） | HDR-17 | launcher が `runRuntimeValidation` だけを呼ぶこと。package.json の script を変えないこと | — |
| C15 | 本番の認可の有効化 | 本番の `authorizeRuntimeValidation` は常に `operation_not_enabled` | 有効化の一行の変更 | L3 の決定 | 不要 | HDR-19 | 無効の間は常に拒否すること | — |

## 7. 実行の evidence の provenance（r1 から変えない点と、receipt との対応）

evidence の種類（r1 §4.1）は変えない。種類は `CONTROLLER_OBSERVED_HOST`、`CONTROLLER_COMMAND_RESULT`、`LIMA_REPORTED`、`GUEST_REPORTED`、
`CONTROLLER_DERIVED`、`DURABLE_RECORD` の 6 つ。receipt との対応は次のとおり。

| 事実 | receipt | 集め方（r1 §4.2〜4.8 と同じ） |
|---|---|---|
| VM の作成 | 作成の receipt（S7） | create の前の list、create の exit、instance の directory、ledger の intent と outcome |
| 構成と image の identity | 作成の receipt と構成の照合の receipt（S7、S8） | `lima.yaml` の digest、list の構成の field の一致、base disk の SHA-256。Lima 2.2.1 での扱いの確認は HDR-11 |
| guest transport の identity | guest の receipt（S9） | run ごとの challenge の照合 |
| workload の実行、資源と network の制御 | guest の receipt | `GUEST_REPORTED` と、Controller の再計算。独立の証拠ではない（WP4-P2）。外側の VM の network は分離を主張しない（D6） |
| VM の削除 | 削除の receipt（S10） | delete の exit、list、instance の directory がないこと、process の classification |
| ledger と registry を閉じたこと | CLOSE の receipt（S11） | `closeRun` の `ledgerDigest`、ledger の replay、`audit()` |
| 時間の新しさ | 各 receipt が持つ reading | R1、R2、R3a、R3b、R3c、R4。どれも high-water より新しいこと。notAfter と budget |
| 一度だけの acceptance | record（S12） | 一つの lease に一つの record、判定は一度だけ |

合成の evidence を昇格させないこと:
- TEST の lease からは、TEST の receipt、TEST の record、SYNTHETIC_TEST の summary だけが出る。
- 本番の検査は TEST の集合を見ない。TEST から PRODUCTION に移す関数は作らない。

## 8. WP6 の実装の順序（修正版）

全 WP に共通する事項:
- **禁止:**
  - VM、Lima、network、guest、workload の実行。
  - Policy、pin した 2 つの試験、B2 の定数と鍵、`TRUSTED_OPERATION_KEYS` の変更。
  - 入口の定数と本番の認可の有効化。package.json と lockfile の変更。push、merge、Studio。
- **試験:** WP ごとに typecheck、`npm test`、check、check.test、b2-entry、test:b1、mutation を走らせる。
- **review:** WP ごとに L2 の review。boundary の規則の変更は、Verifier / 契約の変更として別の review。WP ごとに止める。

### 8.1 WP6-1 の範囲（修正版）

| 項目 | 内容 |
|---|---|
| 前提 | この r2 の承認（HDR-15）と、§2.1 の限界の受け入れ（HDR-18） |
| 変えてよい code | `config-writer-authority.ts`、`runtime-validation-config-writer.ts`、`transport-authority.ts`、`async-process-transport.ts`、`process-transport.ts`、`trusted-capabilities.ts`、`async-execution-orchestrator.ts`、`src/testing/*` の試験の登録の関数、試験、`boundary.test.ts`、`stage2b-identity-binding.test.ts` などの pin していない静的な試験 |
| 内容 | (1) `recordApprovedConfigWriter` を export しない。APPROVED は writer の module が自分で作った writer だけに付ける。(2) `recordTransportAuthority` を試験の印（TEST_DOUBLE、REAL_WITH_TEST_ADAPTER）の関数と分ける。`REAL_GATED` は transport の class の private constructor の中だけで付ける。(3) `markProductionOrchestratorCapabilities` を export しない（同じ module の中の固定値だけ）。(4) 試験の印を付ける関数は、本物の本番の object には付けられないようにする（排他） |
| 作らないもの | lease、RV の transport の factory、guest channel、record の issuer、launcher。本番の発行の経路を新しく作らない |
| B2 | 振る舞いを変えない。`REAL_GATED` は今と同じく `fromExecutionDecision` だけから出る（B2 の gate が false なので、作れないまま） |
| 試験 | 3 つの関数が export されていないこと（module の export の一覧の静的な検査）。偽の object、Proxy、コピー、別の class の instance に印が付かないこと。試験の印と本番の印の排他。既存の試験がすべて通ること。pin した 2 つの試験の hash が変わらないこと |
| Human Gate | L2。boundary の規則の変更の別の review |
| 受け入れ基準 | 任意の object に本番の印を付ける公開関数が、src に一つも残らない。本番の発行の経路は増えていない |

### 8.2 残りの WP

| WP | 前提 | 変えてよい code | 追加の禁止 | 試験 | Human Gate | 受け入れ基準 |
|---|---|---|---|---|---|---|
| WP6-2 run lease | WP6-1 | entry（`beginRuntimeValidationRun`、lease、admission の消費）、`checkVmCreationBinding` を L5 に移す、testing | entry の pin した export と rule の列を変えない | lease の一方向の状態、段階の一度の使用、admission の二度目の消費の拒否、TEST と PRODUCTION の交差 | L2 | 定数が false の間、本番の lease は作れない |
| WP6-3 Phase A と PRECHECK | HDR-01、HDR-07 | readiness（`lima-backend` の import を外す）、`lima-host-checks`、testing | Lima を呼ばない。pin した試験の basis を変えない | §5.1 の各項目の境界。Phase A が transport と backend に依存しないこと。PRECHECK が evidence にならないこと | L2 | GO の規則は変わらず、§5.2 の条件では NO-GO のまま |
| WP6-4 RV の transport と S3〜S6 | WP6-2、WP6-3、**HDR-02** | `async-process-transport`（`fromRunLease`）、`lima-backend`（RV の分岐）、config writer（lease の下の open、消さない reconcile） | `APPROVED_PROCESS_ADAPTERS` に加えない（HDR-03 の前）。B2 の分岐を変えない | lease がなければ作れないこと。adapter が未承認なら拒否すること。fake の adapter で S3〜S6 と F3〜F6 | L2 | 本番の transport は承認済みの adapter と EXECUTION の lease がそろうまで作れない |
| WP6-5 作成、起動、構成の照合（S7、S8） | WP6-4、HDR-11 | collector、`lima-command`（照合の field の集合）、acceptance の record の欄 | 実際の Lima の file を読まない | 1 field だけ違う構成を、それぞれ拒否すること。`lima.yaml` と base disk の読み取りの安全性。F7、F8 | L2 | 照合の失敗で guest に進まず、cleanup に進む |
| WP6-6 guest channel（S9） | WP6-5、HDR-03、HDR-04、HDR-05 | guest channel、本番の guest の集合 | HDR-04 の前は install と provision の command を作らない | command の列、順序、challenge、TEST の guest との排他、F9 | L2 | 本番の guest の authority は channel からだけ出る |
| WP6-7 削除、閉じること、record（S10〜S12） | WP6-6 | collector、acceptance（record の issuer、一度だけの acceptance） | 呼び出し側の値を record に入れない | 一つの lease に一つの record。TEST の receipt の拒否。F10〜F12 | L2 | 本番の record は本番の receipt からだけ作られる |
| WP6-8 時間と cleanup の authority | WP6-7、HDR-21 | lease（CLEANUP_ONLY）、run | registry と ledger の module を、例外の範囲の外で変えない | 台本の clock で R1〜R4、notAfter、budget、cleanup の猶予。失効の後も cleanup ができること | L2 | 実行の authority の失効が cleanup を止めない |
| WP6-9 run の流れ（無効のまま）と launcher | WP6-2〜8、HDR-17 | `runtime-validation-run`、launcher、boundary の規則 | 定数を true にしない | 定数が false の間は何も起動せず、何も書かないこと。fake の adapter と TEST の lease で S1〜S12 と F2〜F12 | L2、boundary の別の review | 無効の間は REFUSED |
| WP6-R recovery の入口 | WP6-9、**HDR-16** | recovery の入口 | delete と list 以外の操作を作らない | 記録した VM だけを扱うこと。新しい grant を使わないこと | L2 | 決定がなければ作らない |
| WP5b raw と summary の保存 | WP6-9、HDR-06、HG-WP5-1 | 決定に従う writer | repository に raw を書かない | WP5 の一時 file の試験の形 | L2 | 決定の範囲だけに書く |
| WP6-10 有効化の準備 | 全 WP、HDR-08、HDR-09、HDR-19、L3 | pin した試験と check.test.mjs の pin、Agent の有効化、workload の束縛、本番の認可と入口の定数 | 実行しない | 更新した pin の試験と全体の試験 | L3（別の決定） | 差分が決定の範囲と一致する |
| WP1b、L4〜L6 | WP6-10 | 鍵の登録だけ | Kiro は起動しない | 既存の鍵の試験 | Human | — |

## 9. P0 / P1 の Human Gate の登録簿（更新）

| ID | 内容 | 重大度 | r2 の扱い | 残る決定 |
|---|---|---|---|---|
| P0-1 | GO の前の Lima の呼び出し | P0 | Phase A は Lima を呼ばない。S4 は既にある例外の範囲（C1） | HDR-01 |
| P0-2 | B2 の共有の gate | P0 | RV の lease から transport を作る設計。ただし Policy 上は Allowed と言えない（C2） | **HDR-02** |
| P0-3 | `real_os_primitive_release` | P0 | Denied のまま（C3） | HDR-03 |
| P0-4 | guest への配置 | P0 | Denied のまま（C4） | HDR-04 |
| P0-5 | pin した試験 | P0 | WP6-10 に延期（C8） | HDR-08 |
| P0-6 | 静的な制限だけの authority | P0 | 導出の連鎖と、class の brand（§2）。WP6-1 で印を付ける公開関数を取り除く | HDR-15、HDR-18 |
| P0-7（新規） | 同じ process の任意の code は防げない | P0 | 限界として明記（§2.1）。T1〜T3 の前提に依存する | **HDR-18** |
| P0-8（新規） | Phase A の GO は今の条件では到達できない | P0 | §5 で証明した。PRECHECK を分けた | WP6-3、WP5b、WP6-10、WP1b、L4 |
| P1-1 | 外側の VM の network | P1（解釈によって P0） | 分離を仮定しない（C5） | HDR-05 |
| P1-2 | Agent の有効化 | P1 | WP6-10 | HDR-09 |
| P1-3 | reconcile の削除 | P1 | 本番の mode では消さない（C11） | HDR-10 |
| P1-4 | 生の evidence の保存 | P1 | C6 | HDR-06 |
| P1-5 | measured の経路 | P1 | RV は B2 の orchestrator を使わない（C7） | 設計の review |
| P1-6 | 時間の新しさ | P1 | 各段階での再検査（§3） | 設計の review |
| P1-7 | evidence の独立性 | P1 | receipt と evidence の種類（§7） | 設計の review |
| P1-8 | 構成の照合 | P1 | S7 と S8 | HDR-11 |
| P1-9 | guest の道具の前提 | P1 | Agent の verify-runtime で fail closed | HDR-12 |
| P1-10 | guest への transport | P1 | guest channel（S9） | HDR-03、HDR-04 |
| P1-11 | 受入基準の値 | P1 | 変更なし | HDR-13 |
| P1-12 | 鍵の有効期間 | P1 | 変更なし（WP1b） | L4 |
| P1-13（新規） | process が落ちた後の recovery の Lima の呼び出し | P1 | C12。決定まで recovery の入口を作らない | **HDR-16** |
| P1-14（新規） | cleanup の時間の上限 | P1 | C13 | HDR-21 |
| P1-15（新規） | 入口と launcher、既にある module の循環 | P1 | C14、§2.3 | HDR-17 |
| P1-16（新規） | 本番の認可の有効化 | P1 | C15 | HDR-19 |
| P2-6 | `tools/prep/ci.mjs` がときどき失敗する | P2 | **未解決。** 60 s の timeout による SIGTERM という仮説は確かめていない。仮説だけを根拠に timeout を変えない。失敗の理由（`r.error`、`r.signal`、所要時間）を出す変更を、別の review の後に入れてから判断する | HDR-14 |

## 10. Human の決定の依頼

| ID | 決めてほしいこと | 状態 |
|---|---|---|
| HDR-01 | readiness を Phase A（Lima を呼ばない）と Phase B（S3〜S6、GO の後）に分けること | 方針 D1 で設計を承認済み。WP6-3 の実装の承認が要る |
| HDR-02 | RV 専用の authority（lease から transport を作る）を、Policy の改訂または文言の明確化で許すか | **新しい Policy の決定**。決まるまで WP6-4 は止める |
| HDR-03 | `real_os_primitive_release` に、RV の run の内部だけの例外を加えるか | Policy の決定 |
| HDR-04 | `guest_image_or_tool_installation` に、固定の runtime と Agent の配置だけの例外を加えるか | Policy の決定 |
| HDR-05 | 外側の VM の Lima の既定の network をどう扱うか | Policy の決定 |
| HDR-06 | 生の evidence を memory だけにするか、`raw/` に書く例外を加えるか | Policy の決定 |
| HDR-07 | Lima の binary の pin の値を、Human が取得した Lima 2.2.1 の archive から決めること | Human の作業 |
| HDR-08 | pin した試験と check.test.mjs の pin の更新を、WP6-10 として別の決定で行うこと | 方針 D8 で延期を承認済み |
| HDR-09 | Agent の有効化を WP6-10 で行うこと | Human の決定 |
| HDR-10 | 本番の mode の reconcile は消さず、`RECOVERY_REQUIRED` で止めること | Human の決定 |
| HDR-11 | 構成の照合の field の集合と、Lima 2.2.1 での `lima.yaml` と base disk の扱いを確かめる方法（実機での確認は L4 以降の Human の作業） | Human の決定 |
| HDR-12 | 承認済みの image の guest の道具を確かめる方法 | Human の決定 |
| HDR-13 | 受入基準の値（HG-WP7-3） | Human の決定 |
| HDR-14 | `ci.mjs` の失敗の理由を出力する変更を行うか（timeout は変えない） | Human の決定 |
| HDR-15 | この r2 の設計を承認し、§8.1 の範囲で WP6-1 に進むこと | Human の独立の review |
| HDR-16 | 落ちた run の recovery での Lima の呼び出し（記録した VM の delete と確認）を、Policy の範囲とするか | **新しい Policy の決定** |
| HDR-17 | 本番の入口を `runRuntimeValidation`（新規）とし、`executeRuntimeValidation` を拒否のままにすること。launcher の置き場所と boundary の規則の変更。entry と acceptance の循環を WP6-10 で外すか | Human の決定 |
| HDR-18 | §2.1 の限界（同じ process の任意の code は防げない）と、T1〜T3 の前提を受け入れるか。受け入れないなら、§2.7 の別の構成が要る（この Stage の範囲の外） | **Human の決定** |
| HDR-19 | 本番の `authorizeRuntimeValidation` の `operation_not_enabled` を外す時期（L3） | Human の決定 |
| HDR-21 | cleanup の猶予の上限（notAfter と budget を過ぎた後の、記録した VM の削除の時間） | **新しい Policy の決定**（単一使用の authorization の範囲の解釈） |

HDR-20 は欠番にした（r2 の検討で、HDR-17 にまとめた）。

## 11. 状態

- この文書は設計だけで、Policy、code、試験、pin を変えていない。
- 実行は一度もしていない。VM、Lima、network、guest、workload はすべて NOT_RUN。
- 本番の入口は REFUSED のまま。本番の発行の経路は一つも作っていない。
- 次の一手は Human の独立の review。HDR-15 と HDR-18 が決まるまで WP6-1 に進まない。ここで止める。
