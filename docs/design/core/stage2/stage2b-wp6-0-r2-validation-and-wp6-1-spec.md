# Stage 2B WP6-0 r2 の検証と WP6-1 の準備（Human Review package・設計だけ・未実装・未実行）

| 項目 | 値 |
|---|---|
| 基準の commit | `b9e78063c4bcdaf38752765f703bb5644183cc57`（WP6-0 r2） |
| Human Decision | HD-0001（`Execution-Authorized: NO`） |
| Policy の SHA-256 | `24366323ad6cbc0e47102ae1cd47e3c1dd281b47b93a8c4e433d5e3bff701755`（変更しない） |
| 方法 | source を読むことと、文字列の検索だけ。試験、mutation、check、VM、Lima、network、guest、workload は実行していない |
| 変更 | この文書を追加しただけ。code、Policy、pin した試験、Studio、Candy、B1 の evidence は変えていない |

## 1. 要約

- **WP6-0 r2 の判定: 部分的に成り立たない（P0 が 3 件残る）。**
  1. **r2 の module の層（§2.3）は、今の boundary の規則と両立しない。**
     - r2 は、package の entry（`src/index.ts`）から届く module に RV の lease と receipt を確かめさせる設計だった。
       該当するのは `lima-backend.ts`、`async-process-transport.ts`、`transport-authority.ts`、`config-writer-authority.ts`。
     - しかし boundary の試験は、次の module が package の entry から届かないことを要求している:
       隔離した `vm-config-writer.ts`、config writer の factory、`host-clock-source.ts`。
     - entry から届く module が RV の module を import すると、これらが届くようになり、規則に反する。
     - 規則を変えずに、import の循環も主張に基づく登録も使わずに済む方法は、見つからなかった（V-P0-1）。
  2. **Phase A の到達の分析に、もう一つの止めるものが抜けていた。**
     - `PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false` の間は、private run registry は OS の一時 directory の root しか開かない。
     - ところが `checkPrivateRuntimeRoot` は、一時 directory の root を拒否する。
     - そのため `nonce_registry` と `private_root` は、同時に VERIFIED にならない。
     - この定数は B2 と共有している。方針 D3（B2 の実行の定数を変えない）とも衝突する（V-P0-2）。
  3. **前提 T1 は、そのままでは成り立たない。**
     - eim-v2 の manifest が束縛するのは、`packages/runner-controller/src` と `packages/verifier-core/src` などに限られる。
     - r2 が src の外に置くとした launcher は、束縛の外になる。Controller の host の Node.js も pin されていない（V-P0-3）。
- **WP6-1 の準備:** 3 つの関数の呼び出し元をすべて調べ、最小の変更を書いた（§5）。
  - transport の `REAL_GATED` と orchestrator の印は、package の entry から届く module の中だけで閉じられる。新しい発行者も要らない。
  - config writer の `APPROVED` は、§5.1 の理由で、boundary の規則か、pin していない security の試験の文字列を変えないと閉じられない。
- **推奨:**
  - WP6-1 の全体（r2 §8.1）は **NO-GO**。
  - transport と orchestrator の部分（WP6-1a）は、Human の承認の後に **条件付きの GO**。
  - config writer の部分（WP6-1b）は、HDR-24 が決まるまで **NO-GO**。
  - WP6-2 より前に、WP6-0 の r3（層の再設計）が必要。

## 2. WP6-0 r2 の検証の結果

| # | 検証の対象 | 結果 | 根拠（source） | 所見 |
|---|---|---|---|---|
| 1 | 本番 authority の導出と module の所有 | **成り立たない（部分）** | boundary.test.ts 518〜525（隔離 module は package の entry から届かない）、858（`host-clock-source.ts` も同じ）、874（factory も同じ）。index.ts は `lima-backend`、`async-process-transport`（一部）、`trusted-capabilities`、`async-execution-orchestrator` を export する | V-P0-1 |
| 2 | 前提 T1〜T3 | T1 は **過大**。T2、T3 は前提として妥当 | `code-integrity.ts` 162〜176: `INTEGRITY_SOURCE_TREES` は 2 つの src、`INTEGRITY_FILES` は package.json、lockfile、prep-policy.json など、第三者の依存は `canonicalize` だけ。guest Agent と workload は別の digest | V-P0-3。T2 の launcher の検査は `process.` を使うので、boundary の規則（src の中では隔離 module だけ）に従う必要がある |
| 3 | S1〜S12 | 順序は正しい。**欠けている遷移がある** | — | V-P1-1〜V-P1-5 |
| 4 | F2〜F12 | 方針は妥当。**確かめていない前提がある** | `run-registry.ts` 626（`closeRun` は ledger の最終状態を束縛する） | V-P1-6（VM なしで閉じる run を ledger が表せるか、確かめていない） |
| 5 | Phase A の GO に届くか | r2 の結論（UNREACHABLE）は正しい。**理由が一つ足りない** | `run-registry.ts` 133〜135、`private-ledger-store.ts` 28、77〜79 | V-P0-2 |
| 6 | PRECHECK_PASSED の分離 | 成り立つ | `isIssuedPreflightEvidence` は `ISSUED_EVIDENCE` だけを見る（readiness 87〜89） | PRECHECK の結果を別の型にすれば、admission には入らない |
| 7 | Production と TEST の分離 | 今は成り立つ。ただし B2 の定数に頼っている | §3 | V-P1-7（orchestrator の印と実行の capability の印が同じ map） |
| 8 | 既にある import の循環 | entry と acceptance の循環を確かめた | `runtime-validation-entry.ts` 19 が acceptance を import、`runtime-validation-acceptance.ts` 18 が entry を import | r2 の記述どおり。ほかに WP6-1 で新しい循環は要らない（§5） |
| 9 | Policy との矛盾 | r2 の表に 3 件足りない | §7 | C16〜C18 |
| 10 | pin した試験との両立 | r2 の §2.4 に足りない制約が 2 件ある | `stage2b-entry-admission.test.ts` 65 行の `ctxFor` は `backend: undefined` を持つ `PreflightContext` を作る。169〜174 行は `runtime-validation-entry.ts` の `admitRuntimeValidation` の本文の文字列を検査する | V-P1-8、V-P1-9 |

## 3. P0 / P1 / P2 の所見

### P0

**V-P0-1 r2 の層は boundary の到達の規則と両立しない**
- r2 §2.3 は、次の import を置いていた。
  - L4 の `lima-backend` が L3（transport の RV の factory、writer、guest channel）を import する。
  - L3 の transport（`async-process-transport.ts`）が L2 の entry を import する（`fromRunLease`）。
- `lima-backend` と `async-process-transport` は package の entry から届く。そのため、上の import で次のものが届くようになる。
  - writer の factory と、隔離した `vm-config-writer.ts`。
  - entry → readiness → `host-clock-source.ts`。
- どれも boundary の試験（518〜525、858、874 行）に反する。
- 規則を変えずに済ませるには、package の entry から届く module が、RV の authority を判断しないことが必要。
  - 例えば、RV の transport と backend の受け入れを、package の entry から届かない RV の module に置く。
- その場合、entry から届く `lima-backend` が RV の transport を受け入れる方法を決める必要がある。今は `REAL_GATED` を B2 の定数で拒否する（`checkTransportAuthority`）。
  - 受け入れのための印を entry から届く module に置けば、その印を付ける関数は公開されることになり、主張に基づく仕組みに戻る。
- **結論:** RV の層を r3 で設計し直す必要がある。選択肢は次の二つで、どちらも Human の決定が要る（HDR-23）。
  - (a) boundary の到達の規則を、Verifier / 契約の変更として改める。
  - (b) RV の流れが `lima-backend` を使わず、RV 専用の backend を package の entry の外に持つ。
    この場合 `LimaBackendLogic` は共有できないので、共有の部分の切り出しが要る。
- r3 が決まるまで、WP6-2 以降は進めない。

**V-P0-2 private run registry の本番の root は、今の定数では開けない**
- `PrivateRunRegistry` の root の検査（`run-registry.ts` 133〜135）は、一時 directory の test root 以外を
  `production_private_ledger_write_not_authorized` で拒否する（`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false`）。
- `checkPrivateRuntimeRoot` は一時 directory を `private_root_shared_or_temporary` で拒否する。
- そのため、`nonce_registry`（保持した registry）と `private_root`（実際の root の検査）は同時に VERIFIED にならない。認可の S1（`beginRun`）も本番の root ではできない。
- この定数は B2 と共有している（B2-P1c）。
  - 書き換える変更は、例外の path（`private-ledger-store.ts`）の範囲にある。
  - しかし方針 D3 は「B2 の実行の定数を変えない」で、この定数がそれに含まれるかは決まっていない。
  - RV 専用の root の authority を作るか、共有の定数を変えるかを、Human が決める必要がある（HDR-22）。
- r2 §2.6 の「無効のままにするもの」の表にも、この定数が抜けていた。

**V-P0-3 T1（code の同一性）が成り立つ範囲**
- eim-v2 が束縛するもの:
  - `packages/runner-controller/src` と `packages/verifier-core/src` の全体。
  - 決まった file（package.json、lockfile、`prep-policy.json` など）。
  - 依存の `canonicalize`、workspace の link。
- guest Agent と workload は、別の digest で束縛する。
- 束縛しないもの:
  - (1) src の外の launcher（r2 HDR-17 の案）。
  - (2) host の Controller の Node.js の binary（`NODE_RUNTIME_PIN` は guest の archive の pin）。
  - (3) `typescript` など、記録だけの package。
- T1 を成り立たせるには、次の二つを決める必要がある（HDR-25、HDR-26）。
  - launcher を束縛の中に置くこと。src の中に置くなら、`process.argv` を読む隔離 module として boundary の規則を変える。src の外に置くなら、`INTEGRITY_FILES` に加える（digest の意味が変わる）。
  - host の Node.js の版を記録して検査すること。

### P1

| ID | 所見 | 根拠 | 影響 | 推奨 |
|---|---|---|---|---|
| V-P1-1 | 人間の中断（Ctrl-C、SIGINT、SIGTERM）の遷移がない | Node.js の既定では SIGINT で process が終わる。S7〜S9 で中断されると、process が落ちたときの recovery と同じになる | 記録した VM が残る | launcher の signal の扱いを設計する（中断は実行の authority の失効と CLEANUP_ONLY への移行）。`process.` の許可は boundary の規則の変更になる（HDR-27） |
| V-P1-2 | registry の lock を失ったとき（`isHeld()` が false）の遷移がない | B2 の orchestrator は、create、prepare、target の前に registry の lock と context を再検査する（`AsyncGuardedBackend`） | lock を失った run が進みうる | S3〜S9 の各段階の guard に `isHeld()` と context（HEAD、eim-v2）の再検査を加える |
| V-P1-3 | 実行の途中で code や Policy が変わったときの遷移がない | 同上（B2 は `sameSnapshot` で再検査する） | 署名した code と違う code で進みうる | 同上 |
| V-P1-4 | 本番の `authorizeRuntimeValidation(envelope)` は clock も record も受けない | `runtime-validation-authorization.ts` 212〜220 | r2 の S1（R1、registry、`beginRun`）は今の signature では書けない | WP6-10 の前に、本番の認可の signature の変更を設計する（HDR-19 と合わせる） |
| V-P1-5 | 時計の reading の数と名前が r2 の中でそろっていない | r2 §3（R2 は S2 と S3 の両方）、§7（R1、R2、R3a、R3b、R3c、R4 の 6 つ） | 試験の設計で混乱する | r3 で、段階ごとに一つの名前に決める |
| V-P1-6 | VM の前に拒否した run を、ledger と registry が閉じた状態として表せるかを確かめていない | `closeRun` は ledger の最終状態と digest を束縛する。空の ledger の最終状態は確かめていない | F2〜F6 の「閉じる」が書けないおそれ。閉じられないと `audit()` が空にならず、以後の run がすべて止まる | WP6-2 の前に、ledger の語彙を読んで確かめる。足りなければ、例外の path（ledger、registry）の中の変更を設計する |
| V-P1-7 | `trusted-capabilities.ts` の一つの `ORIGIN` map が、orchestrator の capability と実行の capability の両方の印を持つ | 37〜70 行 | orchestrator の印を付ける関数で実行の capability の object に PRODUCTION を付けると、`executeOneVmSmokeAsyncCore` の 225 行の origin の照合を通る。今は B2 の定数と `instanceof` の検査が止めている | §5.3 で map を分ける |
| V-P1-8 | Phase A の `PreflightContext` は `backend` の field を残す必要がある | pin した試験の 65 行は `backend: undefined` を持つ object literal を作る。TypeScript は、型にない field を拒否する | field を消すと、pin した試験の typecheck が失敗する | Phase A は `backend` を受けて無視するか、Lima の context が無いときに basis `no Lima backend` を返す |
| V-P1-9 | pin した試験の 169〜174 行は、`admitRuntimeValidation` の本文の文字列を検査する | `const evidence = collectPreflightEvidence(ctx);`、`runtimeValidationGrantBindings(ctx.grant)?.expected.privateDataRoot`、`checkPrivateRuntimeRoot, true);` | admission の消費を `admitRuntimeValidation` の中に書くと、衝突しうる | lease と admission の消費は別の関数に置く（r2 の `beginRuntimeValidationRun` のまま） |
| V-P1-10 | Phase A の GO には、本番の認可の前に nonce の消費と `beginRun` が要る（readiness の項目 2 と 5 が grant を要求する） | readiness 172〜176、195〜205 | NO-GO の run でも、Human の署名を一つ使い、registry に run が一つ増える | 署名の前に PRECHECK を使う手順にする。NO-GO の run を閉じる（V-P1-6） |
| V-P1-11 | 外側の VM の network の扱いが決まっていない（D6） | `lima-command.ts` の構成の comment `OUTER_VM_HOST_LOOPBACK_BLOCK: NOT_AVAILABLE_ON_LIMA_2_2_1` | evidence が外側の VM の分離を主張しないことは設計したが、Policy の判断は残る | HDR-05 |

### P2

| ID | 所見 | 推奨 |
|---|---|---|
| V-P2-1 | WP6-1 で、「REAL_GATED の印を持つ偽の transport を下流が拒否する」試験の一部が書けなくなる（偽の印を付けられなくなるため） | 下流の検査（`measured-evidence.ts` の `instanceof` と `adapterApproved`、`checkTransportAuthority`）は残す。試験は「偽の印を付けられないこと」と、静的な検査に置き換える（§6） |
| V-P2-2 | `tools/prep/ci.mjs` がときどき失敗する | **未解決。** 60 s の timeout による SIGTERM という仮説は確かめていない。timeout は変えない（HDR-14） |
| V-P2-3 | `boundary.test.ts` などの静的な試験は、source の文字列の一致に頼っている（例: `stage2b-async-binding.test.ts` 182〜203 行） | 変更のたびに、同等か、より強い検査に置き換える。弱める変更はしない |

## 4. Authority の依存の表（今の source）

| authority | 持ち主の module | 印を付ける関数 | 公開 | 呼び出し元（src） | 呼び出し元（試験） | 判断する場所 | package の entry から届くか |
|---|---|---|---|---|---|---|---|
| config writer `APPROVED` | `config-writer-authority.ts` | `recordApprovedConfigWriter(writer)` | module として export（index からは export しない） | `runtime-validation-config-writer.ts` 133 行（実際の root の検査の後） | `stage2b-config-writer.test.ts` 240、243 行 | `configWriterAuthorityOf` → `lima-backend` の provenance → readiness `verifyNetworkIsolationConfig`、entry `checkVmCreationBinding` | authority の module は届く。factory は届かない |
| config writer `TEST_DOUBLE` | 同上 | `recordTestConfigWriter` | 同上 | `src/testing/*` だけ（identity-binding 288 行で検査） | 同 243 行 | `lima-backend` は TEST か APPROVED なら受ける（`config_writer_not_authorized`） | 届く |
| transport `REAL_GATED` | `transport-authority.ts` | `recordTransportAuthority(t, 'REAL_GATED')` | module として export（index からは export しない） | `async-process-transport.ts` 97 行（`fromExecutionDecision`。B2 の定数、decision、承認済みの adapter の後） | `async-orchestrator.test.ts` 166、`measured-evidence.test.ts` 80、113（偽の object に付ける） | `lima-backend` の `checkTransportAuthority`、`limaBackendProvenance.realTransport` → readiness、`measured-evidence` 90、`smoke-one-vm` 123〜126、`execution-orchestrator` 239、`async-execution-orchestrator` 277、各 transport の `#executionPermitted` | 届く |
| transport `REAL_WITH_TEST_ADAPTER` | 同上 | 同上 | 同上 | `process-transport.ts` 172、`async-process-transport.ts` 104（試験の adapter の後） | — | 同上（synthetic） | 届く |
| transport `TEST_DOUBLE` | 同上 | 同上 | 同上 | `src/testing/transports-for-tests.ts` 11、`async-transports-for-tests.ts` 10 | — | 同上 | 届く |
| orchestrator `PRODUCTION` | `trusted-capabilities.ts`（`ORIGIN`） | `markProductionOrchestratorCapabilities(caps)` | module として export | `async-execution-orchestrator.ts` 309 行（固定の `PRODUCTION_CAPABILITIES`） | なし | `executeOneVmSmokeAsyncCore` 123（origin）、264（permit の発行）、287（measured） | 届く |
| orchestrator `TEST` | 同上 | `markTestOrchestratorCapabilities` | 同上 | `src/testing/async-orchestrator-for-tests.ts` 50 行 | — | 同上 | 届く |
| 実行の capability `TEST` | 同上 | `issueTestExecutionCapabilities` | 同上 | `src/testing/*` | — | 225 行（origin の照合）、run-permit 45 行 | 届く |
| 実行の capability `PRODUCTION` | 同上 | なし（`productionExecutionCapabilities` は常に拒否） | — | — | — | 同上 | 届く |

**信頼できる経路と、信頼できない経路:**
- **信頼できる経路**（今の code の中で、本番の印が付く唯一の場所）: writer の factory の 133 行、`fromExecutionDecision`、`PRODUCTION_CAPABILITIES`。
- **信頼できない経路**（実行時には止まらず、boundary の試験の静的な検査だけで止めている）: 同じ関数を、他の src の module が任意の object に対して呼ぶこと。

**今、実害がない理由:**
- B2 の定数（`REAL_EXECUTION_ENABLED`、`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED`）が false なので、`REAL_GATED` の transport を backend が拒否する。
- measured の判定は `instanceof AsyncRealLimaTransport` と `adapterApproved` を要求する。
- `APPROVED` の writer だけでは、readiness の他の項目が GO を止める。

## 5. WP6-1 の file ごとの変更の計画（実装しない）

共通の制約:
- 新しい本番の発行者を作らない。
- B2 の拒否の振る舞いを変えない。
- TEST_DOUBLE の分離を保つ。
- pin した 2 つの試験を変えない。

### 5.1 `recordApprovedConfigWriter`（WP6-1b、Human の決定が要る）

**閉じ込めの制約（調べた結果）:**
- `lima-backend` は package の entry から届き、writer の authority を `config-writer-authority.ts`（届く）に問い合わせる。
- `APPROVED` の印を付けるのは factory（届かない）。届かない module が、届く module の集合に何かを加えるには、届く module の公開関数が要る。それが今の問題そのものである。
- factory の集合を届く module から読むには、届く module が factory を import する必要がある。そうすると factory と `vm-config-writer.ts` が届くようになり、boundary の規則に反する。
- そのため、boundary の規則を守ったまま「`APPROVED` を factory が作った writer だけに付ける」ことは、今の構成ではできない。

**最小の安全な変更（案 W-B）:**

| file | 変更 |
|---|---|
| `src/config-writer-authority.ts` | `APPROVED_CONFIG_WRITERS` と `recordApprovedConfigWriter` を消す。`ConfigWriterAuthority` は `'TEST_DOUBLE' \| 'FACTORY'` にする。`FACTORY` は「backend に受け入れられる」だけを意味し、承認を意味しない。`recordFactoryConfigWriter` と `recordTestConfigWriter` は排他にする |
| `src/runtime-validation-config-writer.ts` | module の中だけの `APPROVED_RUNTIME_VALIDATION_WRITERS`（WeakSet）を持つ。本番の open（実際の root の検査の後）で、factory が自分で作った wrapper にだけ加える。読み取りだけの `isApprovedRuntimeValidationConfigWriter(w)` を export する。同じ wrapper に `recordFactoryConfigWriter` を付ける |
| `src/lima-backend.ts` | provenance に `configWriter`（参照だけ）を加える。`configWriterAuthority` は `'FACTORY'` を返しうる |
| `src/runtime-validation-readiness.ts` | `p.configWriterAuthority !== 'APPROVED'` を `!isApprovedRuntimeValidationConfigWriter(p.configWriter)` に置き換える（同じ basis の文字列） |
| `src/runtime-validation-entry.ts` | `checkVmCreationBinding` の同じ置き換え（同じ rule `config_writer_not_approved`）。pin した試験が検査する `admitRuntimeValidation` の本文には触れない |
| `test/boundary.test.ts` 864〜875 | 規則の文字列を新しい形に置き換える。factory を import してよいのは readiness と entry だけで、どちらも package の entry から届かない |
| `test/stage2b-config-writer.test.ts` 237〜244、`stage2b-identity-binding.test.ts` 285〜288、`stage2b-async-binding.test.ts` 182〜203 | 同等か、より強い検査に置き換える（§6） |

**移行のリスク:**
- 4 つの試験の file の source の文字列の検査を変える。これらは Verifier / 契約に近い静的な試験なので、変更は別の review が要る。
- readiness と entry が factory を import するようになる。
  - これは boundary の「src のどこも factory を import しない（入口は WP6）」の規則の変更にあたる。
  - 隔離した `vm-config-writer.ts` を import するのは、今のまま factory だけ。
- r2 の WP6-3 は、Phase A から writer の検査を外す。それと重なるので、W-B は WP6-3 か WP6-4 と一緒に行う方が、変更の回数が少ない（HDR-24）。

**代わりの案:**
- W-A: 今のまま残し、静的な制限を既知の限界として記録する。
- W-C: boundary の規則を改め、factory を package の entry から届く module にする。

どれも Human の決定が要る。

### 5.2 `recordTransportAuthority`（WP6-1a）

**最小の安全な変更（循環を作らない）:**

| file | 変更 |
|---|---|
| `src/transport-authority.ts` | `recordTransportAuthority(t, authority)` を `recordTestTransport(t)`（TEST_DOUBLE だけ）に置き換える。process adapter の登録（`recordTestProcessAdapter`、`isTestProcessAdapter`、`isApprovedProcessAdapter`、`isApprovedProcessPrimitive`）は今のまま。`transportAuthorityOf` は、ここから新しい view の module に移す |
| `src/async-process-transport.ts` | private field `#authority`（`'REAL_GATED' \| 'REAL_WITH_TEST_ADAPTER'`）を、private constructor の中で、二つの static factory からだけ付ける。`static authorityOf(t)` は `#authority in t` の brand の検査で読む。`#executionPermitted` は `#authority` を直接読む。`transport-authority.ts` からは adapter の関数だけを import する |
| `src/process-transport.ts` | 同じ形（`REAL_WITH_TEST_ADAPTER` だけ）。`REAL_GATED` は今も作らない（`sync_transport_retired`） |
| 新しい `src/transport-authority-view.ts` | `transportAuthorityOf(t)` = `AsyncRealLimaTransport.authorityOf(t) ?? RealLimaTransport.authorityOf(t) ?? (isTestTransport(t) ? 'TEST_DOUBLE' : undefined)`。import するのは 3 つの module だけ（循環なし）。index からは export しない |
| `lima-backend.ts`、`measured-evidence.ts`、`smoke-one-vm.ts`、`execution-orchestrator.ts`、`async-execution-orchestrator.ts` | `transportAuthorityOf` の import 先を view に変える（振る舞いは同じ） |
| `src/testing/transports-for-tests.ts`、`async-transports-for-tests.ts` | `recordTestTransport` を使う |
| `recordTestTransport` の排他 | `AsyncRealLimaTransport.authorityOf(t)` か `RealLimaTransport.authorityOf(t)` が値を持つ object には付けない（`transport_is_real_class`）。二度目の登録は拒否する（今と同じ） |

**守られること:**
- `REAL_GATED` が付くのは、`fromExecutionDecision` で作った本物の instance だけになる。
- B2 の定数が false の間は作れないので、B2 の振る舞いは変わらない。
- 任意の object に `REAL_GATED` も `REAL_WITH_TEST_ADAPTER` も付けられない。
- TEST_DOUBLE は今のまま、`src/testing/` から付ける。

**移行のリスク:**
- 3 つの試験（`async-orchestrator.test.ts` 165〜169、`measured-evidence.test.ts` 79〜83、112〜113）は、偽の `REAL_GATED` を付けて下流の拒否を確かめていた。これは書けなくなる（V-P2-1）。
  - 置き換え: 偽の印を付けられないことの試験と、下流の検査が source に残っていることの静的な試験。
- boundary.test.ts 340〜350、413〜414 行の規則（関数の名前と、呼び出してよい file）を更新する。
- view の module が増える。index からは export しない（boundary の 348〜350 行の hidden の list に `transportAuthorityOf` を残す）。

### 5.3 `markProductionOrchestratorCapabilities`（WP6-1a）

**最小の安全な変更:**

| file | 変更 |
|---|---|
| `src/trusted-capabilities.ts` | `markProductionOrchestratorCapabilities` を消す。`ORIGIN` を二つに分ける: 実行の capability（`EXECUTION_ORIGIN`。`capabilityOrigin` はこれだけを読む。public API の意味は実行の capability のまま）と、TEST の orchestrator の capability（`TEST_ORCHESTRATORS`、`markTestOrchestratorCapabilities` だけが加える。読み取りは `isTestOrchestratorCapabilities`）。`productionExecutionCapabilities` と `issueTestExecutionCapabilities` の順序は変えない（boundary の 427、532 行は、この二つの関数の間の文字列を切り出す） |
| `src/async-execution-orchestrator.ts` | `PRODUCTION_CAPABILITIES` は `Object.freeze({...})` の module の中だけの定数にする。`orchestratorOrigin(caps)` = `caps === PRODUCTION_CAPABILITIES ? 'PRODUCTION' : isTestOrchestratorCapabilities(caps) ? 'TEST' : undefined`。123 行と 287 行はこの関数を使う。225 行の照合（`capabilityOrigin(built.capabilities) !== origin`）は今のまま |
| `test/boundary.test.ts` 433〜444 | `users` の表の更新。PRODUCTION の origin が同じ module の定数の identity からだけ出ることの静的な検査を加える |

**守られること:**
- 本番の orchestrator の capability は、`executeOneVmSmokeAsync` が渡す一つの定数だけになる。
- 任意の object に PRODUCTION を付ける関数はなくなる。
- 印の種類を取り違えること（V-P1-7）もなくなる。
- B2 の production の入口の振る舞い（AUTHORIZATION で REFUSED）は変わらない。
- `run-permit.ts` 45 行の `capabilityOrigin(capabilities) !== 'PRODUCTION'` は実行の capability だけを読む。src にこの関数の呼び出し元はない（grep で確認）。

**移行のリスク:**
- `capabilityOrigin`（index から export）は、orchestrator の capability に対して `undefined` を返すようになる。
  - 試験でこれを使う所はない（grep で確認）。
  - package の外の利用者の有無は確かめられない（この repository の中にはない）。

## 6. 試験と mutation の表（実行しない）

### 6.1 WP6-1a と WP6-1b の試験

| # | 対象の file | 準備 | 期待する結果 | 失敗とみなす理由 |
|---|---|---|---|---|
| T1 | 新しい `test/stage2b-authority-closure.test.ts` | `transport-authority.ts`、`config-writer-authority.ts`、`trusted-capabilities.ts` の export の一覧を `import * as` で取る | 任意の object を受けて本番の印（`REAL_GATED`、`APPROVED`、PRODUCTION）を付ける export がない | 印を付ける公開関数が残っている |
| T2 | 同上 | `{ kind: 'real', run }` の偽の object、本物の test transport の spread のコピー、`new Proxy(realLike, {})`、`Object.create(AsyncRealLimaTransport.prototype)` | `transportAuthorityOf` はどれにも `REAL_GATED` を返さない | 偽造が通る |
| T3 | 同上 | `withTestAdapter` で作った本物の instance に `recordTestTransport` を呼ぶ | `transport_is_real_class` で拒否する。authority は `REAL_WITH_TEST_ADAPTER` のまま | TEST の印が本物の class に付く |
| T4 | 同上 | TEST_DOUBLE を二度登録する | 二度目は拒否する（今と同じ） | 印が書き換わる |
| T5 | 同上 | `fromExecutionDecision` に偽の decision、本物でない adapter、B2 の定数 false | `real_transport_not_authorized`（今と同じ） | B2 の振る舞いが変わる |
| T6 | `test/async-orchestrator.test.ts`（165〜169 行の置き換え） | 偽の REAL_GATED を作れないことを確かめた上で、TEST_DOUBLE の transport を `transport: () => fake` で渡す | 今と同じ段階（TRUSTED_ADAPTER）で拒否し、process の spec は 0 | 下流の拒否がなくなる |
| T7 | `test/measured-evidence.test.ts`（79〜83、112〜113 行の置き換え） | 偽の object（印なし）と test の transport | `approved_os_process_adapter` が missing に入る。evidence class は `measured` にならない | measured が出る |
| T8 | 新しい試験の file | `executeOneVmSmokeAsyncCore` に `{ ...testCaps }`、`Object.create(testCaps)`、Proxy を渡す | `orchestrator_capabilities_not_issued` | 偽の orchestrator が通る |
| T9 | 同上 | orchestrator の TEST の capability の object を、実行の capability として返す | `capabilityOrigin` が `undefined` なので、`execution_capabilities_origin_mismatch` | 印の種類の取り違えが通る（V-P1-7） |
| T10 | 同上 | 実行の capability の TEST の object を、orchestrator の capability として渡す | `orchestrator_capabilities_not_issued` | 同上 |
| T11 | `test/boundary.test.ts` | `async-execution-orchestrator.ts` の source | `PRODUCTION` の origin は `caps === PRODUCTION_CAPABILITIES` の一か所だけ。`PRODUCTION_CAPABILITIES` は export されない | 本番の orchestrator が二つ目の方法で作れる |
| T12 | `test/stage2b-refusal-boundary.test.ts`（pin、変更しない） | そのまま | 今と同じく通る（B2 Smoke、CANDIDATE_RUN、単一使用の grant） | B2 の拒否が変わる |
| T13 | `test/stage2b-entry-admission.test.ts`（pin、変更しない） | そのまま | 今と同じく通る。`executeRuntimeValidation` は今の rule の列で REFUSED | 入口の振る舞いが変わる |
| T14 | `tools/prep/check.test.mjs`（変更しない） | そのまま | pin の hash が一致する | pin が変わる |
| T15（WP6-1b） | `test/stage2b-config-writer.test.ts`（237〜244 行の置き換え） | test の writer、`{}`、spread のコピー、Proxy | `isApprovedRuntimeValidationConfigWriter` はどれにも false。`recordFactoryConfigWriter` と `recordTestConfigWriter` は排他 | 偽の APPROVED が通る |
| T16（WP6-1b） | `test/stage2b-async-binding.test.ts`（182〜203 行の置き換え） | readiness と entry の source | 置き換えた検査（`isApprovedRuntimeValidationConfigWriter`）が、実 transport の検査の後にあること（今と同じ順序の検査） | 検査が弱まる |
| T17（WP6-1b） | `test/boundary.test.ts`（864〜875 行の置き換え） | src の全体 | `APPROVED_RUNTIME_VALIDATION_WRITERS.add(` は factory の本番の open の中に一か所だけ。factory を import するのは readiness と entry だけ。どちらも package の entry から届かない | 承認の経路が増える |

### 6.2 後の WP の試験（lease と capability。WP6-2 以降、r3 の後）

| # | 対象の file | 準備 | 期待する結果 | 失敗とみなす理由 |
|---|---|---|---|---|
| L1 | `test/stage2b-run-lease.test.ts`（新規） | TEST の admission から TEST の lease を作り、同じ段階を二度使う | 二度目は拒否し、lease は CLEANUP_ONLY になる | 同じ capability を二度使える |
| L2 | 同上 | `revokeExecution(lease)` の後に S3〜S9 の段階を使う | 拒否する。S10 と S11 は使える | 失効の後も実行できる。または cleanup ができない |
| L3 | 同上 | run A の receipt を run B の lease で使う | `receipt_not_for_run` | 別の run に流用できる |
| L4 | 同上 | notAfter を過ぎた台本の clock | 実行の段階は拒否する。cleanup は猶予の内だけ | 古い authority で進む |
| L5 | 同上 | TEST の lease を本番の検査に渡す | 拒否する | TEST が PRODUCTION になる |
| L6 | 同上 | lease の spread のコピー、Proxy、`Object.create` | 拒否する | 偽造が通る |
| L7 | 同上 | CLEANUP_ONLY で create、start、guest channel、writer の open | すべて拒否する | CLEANUP_ONLY が実行の authority を残す |
| L8 | 同上 | CLEANUP_ONLY で、記録していない VM 名の delete | 拒否する | cleanup の対象が広がる |

### 6.3 mutation の表（WP6-1a。実装の後に行う）

| # | 変更 | 検出すべき試験 |
|---|---|---|
| M1 | `recordTestTransport` が `REAL_GATED` を受けるように戻す | T1、T2 |
| M2 | `recordTestTransport` の本物の class の排他を外す | T3 |
| M3 | `authorityOf` の brand の検査を `instanceof` に変える（`Object.create` が通る） | T2 |
| M4 | `#executionPermitted` の `REAL_EXECUTION_ENABLED` を外す | T5（静的な検査も） |
| M5 | `orchestratorOrigin` で、TEST の集合の代わりに実行の capability の集合を読む | T9、T10 |
| M6 | `PRODUCTION_CAPABILITIES` を export する | T11 |
| M7 | `transportAuthorityOf` の view で、TEST の集合を先に読む（本物の class の値を上書きする） | T3 |
| M8 | `measured-evidence.ts` の `instanceof AsyncRealLimaTransport` を外す | T7 と静的な検査 |

## 7. Policy の矛盾（r2 §6 への追加）

| ID | 問題 | 今の Policy の規則 | 判定 | 必要な決定 |
|---|---|---|---|---|
| C16 | 本番の private root の registry と ledger | `production_private_ledger_write` の例外は 3 つの module の変更を許す。code の定数 `PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED` は false で、B2 と共有 | 例外の範囲の変更だが、方針 D3 との関係が決まっていない | HDR-22: 共有の定数を変えるか、RV 専用の root の authority を作るか |
| C17 | launcher と、T1 の束縛の範囲 | Policy の規則は直接にはない。HD-0001 の L5 の署名は eim-v2 を束縛する | launcher が束縛の外だと、署名が実行の code を束縛しない | HDR-25: launcher を束縛の中に置く方法 |
| C18 | boundary の到達の規則 | Policy ではなく、Verifier / 契約の規則（boundary.test.ts） | 変更は別の review が要る（01-boundaries の「Verifier / 契約の変更は別レビュー」） | HDR-23: r3 の層の選択 |

r2 の C1〜C15 は変えない。既にある Denied の操作を、解釈で Allowed にしたものはない。
C2（RV 専用の authority）、C3（primitive）、C4（guest への配置）、C5（外側の VM の network）、C6（raw の保存）、
C12（recovery の Lima の呼び出し）、C13（cleanup の時間）は、決定があるまで Denied か、未決のまま。

## 8. recovery と Policy の検証（Task D）

### 8.1 CLEANUP_ONLY が実行の authority を残さないこと

| 確認 | r2 の設計 | 所見 | 必要な規則 |
|---|---|---|---|
| Lima の操作 | list と、記録した VM の delete | 操作の種類だけを見ると、引数（VM 名）が自由になる | delete の argv は、作成の receipt の VM 名だけで組み立てる（`VM_NAME_PATTERN` と完全一致）。それ以外の名前は拒否する（L8） |
| start | r2 は CLEANUP_ONLY で許さない | 正しい | start、create、copy、shell は CLEANUP_ONLY で拒否する（L7） |
| guest | channel は実行の authority の失効と同時に失効 | 正しい。VM を消せば unit も消えるので、guest の cleanup-unit は要らない | channel は再び開けない |
| config writer | 失効 | 正しい。file は消さない | `write` と `removeOwned` を拒否する |
| ledger と registry | 追記と `closeRun` | 正しい | 追記できるのは DELETE の intent と outcome と、閉じることだけ |
| 取り消し | delete は取り消せない（今の `lima-backend` の規則） | 正しい | 変えない |
| 時間 | notAfter の後も cleanup を許す | 決まっていない（C13、HDR-21） | 猶予の上限を決めるまで、notAfter を過ぎたら delete を一度だけ試し、だめなら `RECOVERY_REQUIRED` |

### 8.2 失敗の遷移ごとの cleanup

| 失敗 | 要る cleanup の authority | cleanup の対象 | 許す操作 | 失効の時点 | `RECOVERY_REQUIRED` の条件 |
|---|---|---|---|---|---|
| F2 | なし | — | ledger と registry を閉じる（V-P1-6 で確かめる） | 拒否した時 | 閉じられない |
| F3、F4（instance なし）、F6 | なし（VM なし） | — | 閉じる | 失敗した時 | 閉じられない。F6 で writer の owned の記録が解決しない |
| F4（instance あり） | なし。**自分のものではないので触れない** | — | 閉じずに止める | 失敗した時 | 常に |
| F5 | なし | — | 閉じずに止める（残りを証拠として残す） | 失敗した時 | reconcile が残りを見つけた |
| F7〜F9 | あり | 作成の intent の VM 名一つ | list、delete、確認、閉じる | 実行の authority は失敗した時。cleanup の authority は S11 の後 | 削除を 4 つの方法で確認できない |
| F10 | あり（再試行） | 同上 | 決めた回数の delete と list | 再試行が尽きた時 | 常に |
| F11 | 閉じることの再試行 | ledger と registry | 追記と `closeRun` | 再試行が尽きた時 | 常に |
| F12 | なし（S11 は済み） | — | — | — | なし（`FAILED_CLEANED_EVIDENCE_INCOMPLETE`） |

### 8.3 process が落ちた後の限界

- memory の lease、receipt、時計の adapter は失われる。
- registry の run は閉じないので、以後の readiness は `nonce_registry` で NO-GO になる（fail closed）。
- recovery の入口は、HDR-16 が決まるまで作らない。
  - その間、人間が Terminal で `limactl delete` を行っても、その操作は ledger と registry に記録されない。
  - registry の run は閉じないまま残る。閉じるには、recovery の入口（`recordRecovery`）か、別の Human の手順が要る。
- ownership journal の未解決の process（Lima の hostagent など）は、PID が診断の値でしかないので、signal の authority にならない（今の規則）。
- 人間の中断（V-P1-1）を、process が落ちたときと同じに扱うか、cleanup に回すかが決まっていない。

### 8.4 必要な Policy の決定

- HDR-16: recovery の Lima の呼び出し。
- HDR-21: cleanup の猶予。
- HDR-22: private root の書き込みの定数。
- HDR-27: signal の扱い（boundary の規則の変更）。
- どれも、決まるまで実装しない。

## 9. 残る Human Gate（更新した登録簿）

| ID | 内容 | 重大度 | 状態 |
|---|---|---|---|
| HDR-15 | WP6-0 r2 の承認 | P0 | **この検証で、r2 は §3 の V-P0-1〜3 のために、そのまま承認できない**。r3 が必要 |
| HDR-18 | 同じ process の任意の code は防げない、という限界の受け入れ | P0 | 未決 |
| HDR-22（新規） | `PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`（B2 と共有）を変えるか、RV 専用の root の authority を作るか | P0 | 未決 |
| HDR-23（新規） | r3 の層の選択。(a) boundary の到達の規則を改める、(b) RV 専用の backend を package の entry の外に置く | P0 | 未決 |
| HDR-24（新規） | config writer の APPROVED の閉じ込め。W-A（今のまま）、W-B（factory の中の集合）、W-C（規則の変更）と、行う時期（WP6-1b を WP6-3 / WP6-4 と一緒にするか） | P1 | 未決 |
| HDR-25（新規） | launcher を eim-v2 の束縛の中に置く方法 | P0 | 未決 |
| HDR-26（新規） | host の Controller の Node.js の版を記録し、検査すること | P1 | 未決 |
| HDR-27（新規） | 人間の中断（signal）の扱いと、launcher の `process.` の許可 | P1 | 未決 |
| HDR-01〜14、16、17、19、21 | r2 §10 のまま | — | 未決 |
| HG-WP0〜WP7、HG-WP5-1〜5 | 前の登録簿のまま | — | 未決 |
| P2-6 | `tools/prep/ci.mjs` がときどき失敗する | P2 | **未解決。** timeout は変えていない |

## 10. GO / NO-GO の推奨

| 対象 | 推奨 | 理由 |
|---|---|---|
| WP6-1 の全体（r2 §8.1） | **NO-GO** | §5.1 の config writer の部分は、boundary の規則か、pin していない security の試験を変えないと実装できない（HDR-24） |
| WP6-1a（transport の REAL_GATED と orchestrator の印の閉じ込め） | **条件付きの GO** | package の entry から届く module の中だけで閉じる。新しい発行者を作らず、B2 の振る舞いを変えない。条件: Human の承認、boundary の規則の変更（関数の名前と呼び出してよい file）の別の review、偽の REAL_GATED の試験の置き換え（V-P2-1）の受け入れ |
| WP6-1b（config writer） | **NO-GO**（HDR-24 の決定まで） | 上と同じ |
| WP6-0 r3 | **必要** | V-P0-1（層）、V-P0-2（registry の root）、V-P0-3（T1）を、設計で解く |
| WP6-2 以降 | **NO-GO** | r3 の後 |
| 実行（L5、L6） | **NO-GO** | P0 が残る |

P0 の矛盾が残るので、ここで止める。回避の仕組みは作っていない。

## 11. 調べた file と、変えた file

**調べた file（読み取りだけ）:**
- 設計の文書: `docs/design/core/stage2/stage2b-wp6-0-authority-policy-design.md`（r2）、`stage2b-runtime-implementation-roadmap.md`、`stage2b-wp0` 〜 `stage2b-wp7`、`stage2b-wp5` の報告書。
- Policy: `prep-policy.json`（読み取りだけ）。
- src: `config-writer-authority.ts`、`runtime-validation-config-writer.ts`、`transport-authority.ts`、`async-process-transport.ts`、
  `process-transport.ts`、`trusted-capabilities.ts`、`async-execution-orchestrator.ts`、`execution-gate.ts`、`run-permit.ts`、
  `lima-backend.ts`、`lima-command.ts`、`measured-evidence.ts`、`smoke-one-vm.ts`、`execution-orchestrator.ts`、`index.ts`、
  `runtime-validation-entry.ts`、`runtime-validation-readiness.ts`、`runtime-validation-authorization.ts`、
  `runtime-validation-acceptance.ts`、`runtime-validation-guest.ts`、`code-integrity.ts`、`run-registry.ts`、
  `private-ledger-store.ts`、`ownership-journal.ts`、`host-clock-source.ts`。
- 試験: `boundary.test.ts`、`public-api-closure.test.ts`、`async-orchestrator.test.ts`、`measured-evidence.test.ts`、
  `stage2b-config-writer.test.ts`、`stage2b-identity-binding.test.ts`、`stage2b-async-binding.test.ts`、
  `stage2b-entry-admission.test.ts`（pin）、`stage2b-refusal-boundary.test.ts`（pin）、`tools/prep/check.test.mjs`、`tools/prep/ci.mjs`。

**変えた file:**
- この文書 `docs/design/core/stage2/stage2b-wp6-0-r2-validation-and-wp6-1-spec.md`（新規）。
- `docs/worklog/current.md`（gitignore の対象。作業の記録）。

code、Policy、pin した試験、Studio、Candy、B1 の evidence は変えていない。
