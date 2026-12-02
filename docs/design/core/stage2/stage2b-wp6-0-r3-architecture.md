# Stage 2B WP6-0 r3 architecture closure（設計だけ・未実装・未実行）

| 項目 | 値 |
|---|---|
| 基準の commit | `dd1d7dd4987175d0f1f12b4dfc1e07e8874bc941`（r2 の検証の報告） |
| Human Decision | HD-0001（`Execution-Authorized: NO`） |
| Policy の SHA-256 | `24366323ad6cbc0e47102ae1cd47e3c1dd281b47b93a8c4e433d5e3bff701755`（変更しない） |
| 方法 | source を読むことと、文字列の検索だけ。試験、mutation、check、VM、Lima、network、guest、workload は実行していない |
| 変更 | この文書を追加しただけ。code、Policy、pin した試験、B2 の共有の gate、Studio、Candy、B1 の evidence は変えていない |

**r2 との関係:**
- この文書は、WP6-0 r2（`stage2b-wp6-0-authority-policy-design.md`）の §2（authority の構成）、§2.3（層）、§4（失敗と recovery）、§8（WP の順序）を置き換える。
- r2 の §3（S1〜S12）、§5（Phase A への到達）、§6（Policy の表 C1〜C15）、§7（evidence）は、この文書で直した点を除いて残す。
- この文書は Policy を改訂しない。実行の許可も与えない。既にある Denied の操作を、解釈で Allowed にしたものはない。

## 0. P0 の解決の表

| ID | 問題（r2 の検証） | r3 の解決 | 状態 | 残る Human の決定 |
|---|---|---|---|---|
| V-P0-1 | r2 の層は boundary の到達の規則と両立しない | **Architecture A** を採る（§1）。package の entry から届く module は、RV の module を一つも import しない。RV の authority は、届かない module の中だけで判断する。届く側への追加は、権限を持たない受け入れの印 `DELEGATED` だけにする | 設計で解決（boundary の規則は弱めない。加えるのは、隔離 module の importer の許可を二つと、新しい隔離 module を一つ） | HDR-23（A の承認）、boundary の規則の追加の別の review |
| V-P0-2 | private run registry の本番の root は、今の定数では開けない | **RV 専用の registry の authority**（§2）。本番の署名を検証した envelope（消費の前の状態）を持つときだけ、`run-registry.ts` と `private-ledger-store.ts` がその root を開く。`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED` と B2 の経路は変えない | 設計で解決（変える file は Policy の例外の path の中） | HDR-22（この方式の承認）、HDR-28（registry の初期化の authority。新規） |
| V-P0-3 | T1 が成り立つ範囲 | **実行の identity の模型**（§3）。launcher を `src` の中の隔離 module にして、eim-v2 の束縛の中に入れる。host の Node.js の binary の SHA-256 と版を、Human が記録した値と照合する | 設計で解決。ただし、同じ user による改ざんと、読み込んだ code と disk の間の TOCTOU は限界として残る | HDR-25、HDR-26、HDR-18 |

**結論:** 三つの P0 は、設計の矛盾としては解消した。ただし、実行を有効にするための P0 の Human の決定（§8）が残る。

## 1. module の境界（Task 1）

### 1.1 今の依存の事実（source で確かめたもの）

**package の entry（`src/index.ts`）から届く module の中に、次のものがある:**
- `lima-backend`、`lima-command`、`lima-host-checks`、`run-registry`、`private-ledger-store`、`code-integrity`、`human-authorization`、
  `process-transport`、`async-process-transport`、`async-process-supervisor`、`trusted-capabilities`、`async-execution-orchestrator`、
  `measured-evidence`、`smoke-one-vm`、`execution-gate`、`controller`。
- `transport-authority` と `config-writer-authority` も、`lima-backend` 経由で届く。

**届いてはならない module（boundary.test.ts の規則）:**

| module | 規則のある行 |
|---|---|
| `os-process-binding.ts`、`os-clock-timer.ts`、`vm-config-writer.ts`（`ISOLATED_MODULES`） | 104、518〜525 行 |
| `host-clock-source.ts` | 858 行 |
| `runtime-validation-config-writer.ts` | 874 行 |
| `src/testing/*` | 294〜297 行 |

**RV の module で、今は package の entry から届かないもの:**
- `runtime-validation-entry`、`-readiness`、`-authorization`、`-acceptance`、`-guest`、`-workload`、`-evidence`、`-config-writer`、`host-clock-source`。

**既にある import の循環:**
- `runtime-validation-entry` と `runtime-validation-acceptance` は、互いを import している（どちらも呼び出しの時だけ使う）。

**import の方向について:**
- 届かない module が、届く module を import することは、規則に反しない。例えば `runtime-validation-entry` は `lima-backend` を import している。
- 規則が禁じるのは、逆の向き（届く module が、届かない module を import すること）だけである。

### 1.2 二つの構成の比較

| 観点 | A: RV 専用の module を package の entry の外に置く | B: 境界の規則を改め、共有の backend に組み込む |
|---|---|---|
| 依存の graph | 届く module の向きは変えない。RV の module だけが、届く module を import する | `lima-backend`、`async-process-transport` が RV の module を import する |
| 循環 | 新しい循環を作らない（§1.4 の規則で固定）。既にある entry ↔ acceptance の循環は残る | lease の確認のために、transport → entry → readiness → … → transport の循環が生まれやすい |
| package の entry から届くか | 届く module は増えるが、増えるのは `run-registry` → `runtime-validation-authorization` の closure だけ（§2.5）。隔離 module、factory、`host-clock-source`、testing は届かないまま | `vm-config-writer`、factory、`host-clock-source` が届くようになる。今の規則（518〜525、858、874 行）を消す必要がある |
| authority の発行と消費 | 発行も判断も、RV の module の中だけ。届く module の `transportAuthorityOf` と `configWriterAuthorityOf` は、RV にとっては「受け入れるかどうか」だけの意味になる | 届く module の中で RV の lease と receipt を確かめるので、届く module が本番 RV の authority を持つことになる |
| B2 の拒否 | 変わらない。`REAL_GATED`、B2 の定数、鍵、gate はそのまま。`DELEGATED` は B2 で measured にも本物にもならない | 共有の判断に RV の分岐が入るので、B2 の拒否の証明に RV の分岐の検査が加わる |
| pin した試験 | 触れない（§1.5） | 触れない。ただし、pin していない boundary の規則を消す |
| 保守の手間 | RV の transport の class が一つ増える。ただし `lima-backend` の VM の lifecycle の logic（`LimaBackendLogic`）は再利用できる（RV の transport を `DELEGATED` として `AsyncLimaBackend` に渡すため）。重複は小さい | module は少ないが、共有の module に RV の分岐が増え、B2 と RV の両方の review が要る |
| 試験のしやすさ | RV の authority を fake の adapter と TEST の lease で試せる。届く module の試験は今のまま | 共有の module の試験が、RV の状態に依存するようになる |
| security の限界 | 同じ process の任意の code は防げない（§3、HDR-18）。`DELEGATED` は誰でも付けられるが、権限を持たない（§1.3） | 同じ限界に加え、package の利用者から RV の内部の code が届くようになる |

**推奨: A。** B は、今の boundary の規則（隔離 module と factory に package の entry から届かないこと）を弱めないと成り立たない。A に、source で見て重い欠点はない。

### 1.3 A の要点: `DELEGATED` の受け入れの印

**問題:**
- `AsyncLimaBackend` の constructor は `checkTransportAuthority` で、transport の authority の記録を要求する。
- `REAL_GATED` は B2 の定数で拒否される。
- RV の transport（package の entry から届かない class）を受け入れてもらう方法が要る。

**設計:**
- `transport-authority.ts` に `DELEGATED` を加え、`recordDelegatedTransport(t)` で記録する。
- 意味: 「authority の判断は、package の entry の外の呼び出し側が行う。この印自体は何も許さない」。
- `lima-backend` は `DELEGATED` を受け入れる。`limaBackendProvenance.realTransport` は false のまま（`authority === 'REAL_GATED'` の式を変えない）。
- B2 の各所での扱い:

| 場所 | `DELEGATED` の扱い |
|---|---|
| `measured-evidence.ts` | `REAL_GATED` でないので `approved_os_process_adapter` が missing になる |
| `smoke-one-vm.ts` の evidence class | 末尾の `unverified` になる |
| B2 の orchestrator | transport は capability からだけ来る（本番は拒否）ので、`DELEGATED` の transport が渡ることはない |

**排他:**
- `DELEGATED`、`TEST_DOUBLE`、`REAL_WITH_TEST_ADAPTER`、`REAL_GATED` は、一つの object に一つだけ付く（今の「一度だけ記録する」規則のまま）。
- `REAL_GATED` と `REAL_WITH_TEST_ADAPTER` は class の private field になる（WP6-1a、§5.1）。そのため、本物の class の instance には `DELEGATED` を付けられない。

**なぜ安全か:**
- RV で本物の command を起こせるのは、承認済みの OS の primitive を持つ RV の transport だけである。
- その primitive は、隔離した `os-process-binding.ts` からだけ出る。その発行は RV の lease を実行時に要求する（§1.4）。
- 偽の object に `DELEGATED` を付けても、本物の process は起きない。RV の判断は、RV の transport の class の brand と lease で行い、
  `transportAuthorityOf` を見ない。

### 1.4 module の graph と import の allowlist（A）

**記号:**
- `[E]` = package の entry から届く。
- `[R]` = 届かない（RV）。
- `[I]` = 隔離 module（届かず、importer が決まっている）。

```
[E] index.ts
 ├─ [E] lima-backend.ts ── [E] transport-authority.ts（+DELEGATED）, [E] config-writer-authority.ts, [E] async-process-transport.ts, [E] process-transport.ts, ...
 ├─ [E] run-registry.ts ── [E] private-ledger-store.ts, [E] ownership-journal.ts
 │        └─ (新) [E→] runtime-validation-authorization.ts（envelope の検証の確認だけ。§2）
 │                    └─ candidate-run-authorization, candidate-integrity, candidate-guest-agent, candidate-extractors,
 │                       candidate-invocation, policy, resource-invariant, human-authorization, host-clock, runtime-pin,
 │                       code-integrity, canonical-digest（どれも [E] になるが、[I]、testing、factory、host-clock-source を含まない）
 └─ ...（今のまま）

[I] runtime-validation-launcher.ts（新。src の中。`process.` を使う唯一の RV の module。importer なし。人間が node で直接起動する）
      └─ [R] runtime-validation-run.ts（新。本番の流れ。importer は launcher と試験だけ）
            ├─ [R] runtime-validation-entry.ts（admission、run lease）── [R] readiness, [R] authorization, [R] acceptance, [E] lima-backend, [E] lima-host-checks
            ├─ [R] runtime-validation-rv-transport.ts（新。RvLimaTransport）── [E] lima-command, [E] process-transport（分類）, [E] async-process-supervisor, [E] transport-authority（DELEGATED）, [R] entry（lease）, [R] runtime-validation-os-adapter
            ├─ [R] runtime-validation-os-adapter.ts（新。HDR-03 まで作らない）── [I] os-process-binding.ts, [R] entry（lease）
            ├─ [R] runtime-validation-config-writer.ts（今の factory）── [I] vm-config-writer.ts, [E] lima-backend, [E] lima-host-checks（WP6-4 から [R] entry）
            ├─ [R] runtime-validation-guest-channel.ts（新）── [R] rv-transport, [R] guest, [E] candidate-lima-transfer, [R] entry
            ├─ [R] runtime-validation-collector.ts（新）── [E] lima-command, [E] run-registry, [E] ledger, [R] entry
            ├─ [R] runtime-validation-acceptance.ts（record の issuer）── [R] collector（receipt）, [R] entry
            ├─ [R] runtime-validation-evidence.ts（WP5）
            ├─ [E] lima-backend.ts（AsyncLimaBackend を DELEGATED の RvLimaTransport で使う）
            └─ [I] host-clock-source.ts（production の時計の reading）
```

**import の allowlist（実装の WP で boundary の規則として加えるもの）:**

| 規則 | 内容 | 今の規則との関係 |
|---|---|---|
| R-A1 | `[E]` の module は、`runtime-validation-*`（`runtime-validation-authorization.ts` を除く）、`host-clock-source.ts`、`src/testing/*` を import しない | 今の 294〜297、858、874 行を一般化する（強める） |
| R-A2 | `[E]` が `runtime-validation-authorization.ts` を import してよいのは、`run-registry.ts` と `private-ledger-store.ts` だけ。import するのは envelope の確認の関数だけ | 新しい許可。package の entry から届く module が増えるので、R-A3 で固定する |
| R-A3 | package の entry の import graph に、`ISOLATED_MODULES`、`host-clock-source.ts`、`runtime-validation-config-writer.ts`、`runtime-validation-run.ts`、`runtime-validation-launcher.ts`、`runtime-validation-entry.ts`、`runtime-validation-readiness.ts`、`src/testing/*`、`candidate-handoff.ts` が入らない | 今の規則の集合を広げる（強める） |
| R-A4 | `os-process-binding.ts` を import してよいのは、`runtime-validation-os-adapter.ts` だけ（HDR-03 の後） | 今は「どの src も import しない」。WP2 の factory と同じ形の、importer 一つの許可 |
| R-A5 | `host-clock-source.ts` を import してよいのは、readiness と run の module だけ | 今は readiness だけ。importer を一つ加える |
| R-A6 | `runtime-validation-launcher.ts` は、`process.` を使ってよい唯一の RV の module で、どの src からも import されない | `ISOLATED_TOKENS` に一つ加える（host-clock-source と同じ形） |
| R-A7 | 新しい循環を作らない。`runtime-validation-entry.ts` が import してよいのは今の 5 つの module だけ（rv-transport、os-adapter、config-writer、guest-channel、collector、run を import しない） | 新しい規則（強める） |
| R-A8 | `[R]` の module は、`measured-evidence.ts`、`verifyPostRunBinding`、`smoke-one-vm.ts` の evidence class、`async-execution-orchestrator.ts` を import しない | 新しい規則（C7） |

R-A4〜R-A6 は、規則を弱めるのではなく、決まった一つの importer や module を加える変更である。どれも Verifier / 契約の変更として、
別の review を受ける。

### 1.5 pin した試験との両立

| pin した試験の行 | r3 の制約 |
|---|---|
| entry-admission 22 行の import | entry は `acceptRuntimeValidation`、`admitRuntimeValidation`、`admitRuntimeValidationCore`、`executeRuntimeValidation`、`isAdmittedRuntimeValidation`、`isProductionAdmission` を export し続ける |
| 65 行の `ctxFor`（`backend: undefined`） | `PreflightContext` は `backend` の field を残す |
| 112、151 行 | `executeRuntimeValidation` は、今の rule の列で REFUSED を返し続ける（本番の入口は `runRuntimeValidation`。HDR-17） |
| 127、132、133 行 | 鍵、Agent、workload の変更は WP6-10 まで行わない |
| 130 行 | `lima_binary`、`guest_image`、`vm_limit` は、Lima の context がないとき basis `no Lima backend` を返す |
| 169〜174 行 | `admitRuntimeValidation` の本文を変えない（lease は別の関数） |
| refusal-boundary の全体 | B2 Smoke、CANDIDATE_RUN、単一使用の grant、`PrivateRunRegistry.open`（test root）の振る舞いを変えない |

## 2. RV 専用の registry の authority（Task 2）

### 2.1 今の実装との比較

| 点 | 今の `checkRoot`（`run-registry.ts` 125〜137） | 今の `openPrivateLedgerStore`（`private-ledger-store.ts` 70〜82） | r3 の RV の経路 |
|---|---|---|---|
| path | 絶対で正規化。末尾の区切りなし | 同じ | 同じ |
| 所有者と mode | 所有者だけ、0700 | — | 同じ |
| symlink | `realpath(root) === root` | — | 同じ。加えて `checkPrivateRuntimeRoot`（`lima-host-checks`。一時 directory、cloud、共有の root を拒否） |
| repository との重なり | 拒否 | — | 同じ |
| 本番の root | `PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED` が false なら、test root 以外を拒否 | 同じ（run の directory の形の test root だけ） | 定数は変えない。**本番の検証済みの RV envelope**（§2.2）が束縛する root と完全に一致するときだけ受ける |
| 束縛 | なし | なし | envelope の `privateDataRoot`。開いた後の clock の anchor が envelope の `registryAnchor` と一致すること |

### 2.2 本番の検証済みの RV envelope（新）

- **持ち主:** `runtime-validation-authorization.ts`。鍵の list `TRUSTED_OPERATION_KEYS` も、この file に置いたままにする（Policy の例外の path）。
- **作る関数:** `verifyRuntimeValidationEnvelope(envelope, reading)`（本番）。
  - 署名、`TRUSTED_OPERATION_KEYS` の鍵、operation の scope、期間（production の時計の reading）、schema を検証する。
  - **nonce は消費しない。**
  - 結果は `VerifiedRuntimeValidationEnvelope`（凍結した object。module の中の WeakSet `PRODUCTION_VERIFIED_ENVELOPES`）。
- **今は作れない:** 鍵が空なので、本番の検証は必ず失敗する。本番の入口の定数が false の間は、関数自体も `operation_not_enabled` で拒否する。
- **試験の経路:**
  - `verifyRuntimeValidationEnvelopeCore(envelope, { anchors, reading })` は、TEST の集合（`TEST_VERIFIED_ENVELOPES`）に入れる。
  - 二つの集合は排他。TEST の envelope は、本番の root を開けない。
- **一度だけ:** registry を開くときに消費する（`ENVELOPE_USED`）。同じ envelope で二つ目の registry は開けない。
- **確認の関数（読み取りだけ）:** `productionVerifiedEnvelopeBinding(v)` は、`{ privateDataRoot, registryAnchor, nonce, notAfterEpochMs }` か `undefined` を返す。

### 2.3 registry と ledger store の RV の経路（新、例外の path の中）

- **`PrivateRunRegistry.openForRuntimeValidation({ verifiedEnvelope, repositoryRoot, limaHome })`**（`run-registry.ts`）:
  1. `productionVerifiedEnvelopeBinding(verifiedEnvelope)` が値を持ち、未使用であること。違えば `rv_envelope_not_verified`。
  2. `root` は `binding.privateDataRoot` そのものを使う（呼び出し側は root を渡せない）。
  3. `checkRoot` の共通の検査（path、所有者、0700、symlink、repository との重なり）。test root の条件の代わりに、
     `checkPrivateRuntimeRoot(root, limaHome, repositoryRoot)` が空であること。
  4. 今と同じ lock の取得と replay。
  5. clock が初期化されていて、その anchor が `binding.registryAnchor` と一致すること。違えば `rv_registry_anchor_mismatch` で、閉じて拒否する。
  6. envelope を使用済みにする。
  7. registry の instance に、private field `#rvBinding`（envelope の束縛）を付ける。
- **`beginRun(runId, nonce, clock)`:**
  - `#rvBinding` があるとき、nonce が `binding.nonce` と一致することを要求する。
  - run の directory の ledger store は、`openPrivateLedgerStore` の RV の経路（下）で開く。
- **`openPrivateLedgerStore({ dataDir, rvRegistry })`**（`private-ledger-store.ts`）:
  - `dataDir` が `<binding.privateDataRoot>/runs/<runId>` の形のときだけ、本番の dir を受ける。
  - `rvRegistry` は `#rvBinding` を持つ registry の instance（brand の検査）。そうでなければ今の規則（test dir だけ）。
- **ownership journal:** run の directory の中に、今と同じく `beginRun` が作る。変更なし。
- **B2 の経路:** `PrivateRunRegistry.open` と `openPrivateLedgerStore` の今の引数の形は、今の規則のまま。B2 の orchestrator はこれらだけを使う。

### 2.4 要件との照合

| 要件 | 満たし方 |
|---|---|
| `PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED` を true にしない | 定数は変えない。RV の経路は別の条件で開く |
| B2 の共有の gate を変えない | `REAL_EXECUTION_ENABLED`、`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED`、B2 の鍵、`PrivateRunRegistry.open` は変えない |
| 署名した authorization と承認した private root に束縛する | root は envelope の `privateDataRoot` だけ。`checkPrivateRuntimeRoot` を通る。anchor は envelope の `registryAnchor` |
| nonce の消費、replay の防止、lock、durable な順序 | 今の `authorizeRuntimeValidationCore` と `beginRun`（nonce の消費と clock の記録を一行で追記）をそのまま使う。envelope の検証は消費しない。消費は registry を開いた後に一度だけ |
| 任意の root、symlink、差し替えた handle、試験だけの authority を拒否する | root は呼び出し側から受けない。realpath の一致。registry と ledger store は instance の brand で確かめる。TEST の envelope は本番の root を開けない |
| 偽の RV authority が本番の ledger の操作に届かない | 本番の検証済みの envelope は、`TRUSTED_OPERATION_KEYS` の鍵での検証からだけ生まれる。WeakSet の外の object は拒否される |

### 2.5 残る決定と限界

- **HDR-22（承認）:** 共有の定数を変えず、この RV の経路で本番の root を開く方式でよいか。
  - 変える file は `run-registry.ts` と `private-ledger-store.ts`（`production_private_ledger_write` の例外の path）と、
    `runtime-validation-authorization.ts`（`trusted_human_key_enablement` の path。鍵の list は変えない。関数を加える）。
  - 後者に関数を加えることが、その例外の範囲（鍵の登録だけ）に入るかは決まっていない。`runner_controller_integration`（`packages/runner-controller/**`）の範囲で扱えるかを含めて、Human が決める。
- **HDR-28（新規）: registry の初期化の authority。**
  - 署名する payload には `registryAnchor`（`CLOCK_INITIALIZED` の digest）が入る。そのため、registry は署名より前に初期化されていなければならない。
  - ところが r3 の RV の経路は、検証済みの envelope がないと本番の root を開かない（鶏と卵）。
  - 選択肢:
    - (a) 人間が Terminal で起動する初期化の入口。空の新しい directory だけを受け、registry と `CLOCK_INITIALIZED` を作る。署名なし。
    - (b) 初期化専用の署名した envelope。新しい operation になる。鍵の scope は `[RUNTIME_VALIDATION_1VM]` に限られるので、Policy の変更が要る。
  - 推奨は (a)。ただし、空の directory という条件と、人間の起動（T2）だけに頼る。Policy の例外の文言「explicit one-time CLOCK_INITIALIZED」に (a) が入るかを Human が決める。
- **package の entry から届く module の増加:**
  - `run-registry` → `runtime-validation-authorization` の closure が届くようになる。source で調べた範囲では、隔離 module、testing、factory、`host-clock-source`、`candidate-handoff` を含まない。
  - 実装の WP で、R-A3 の試験で固定する。もし禁じた module が含まれていたら、その WP を止める。
- **Phase A の GO:** この設計でも、r2 §5 の結論は変わらない。今の条件では UNREACHABLE である。
  - 鍵、Agent、workload、evidence writer に加え、§2 の実装（WP6-5R）と HDR-28 の初期化が要る。

## 3. 実行の identity（Task 3）

| identity | 何を束縛するか | 今の code で確かめられるか | 新しい実装 | 確かめる時 |
|---|---|---|---|---|
| audit した commit | payload の `auditedCommitSha` と、`readGitHead` の HEAD | 一部。`readGitHead` と `snapshotExecutionContext` は B2 で使う。RV の readiness と acceptance は、HEAD と署名値を照合していない（acceptance は record の値を見るだけ） | RV の S1 と各 guard で、`snapshotExecutionContext` の `headSha` が `auditedCommitSha` と一致することを要求する | S1、S3〜S9 の guard、S12 |
| eim-v2 の manifest | src の 2 つの木、package.json、lockfile、Policy、依存、workspace の link | **はい**（`computeExecutionIntegrityManifest`、readiness の `policy_identity`、acceptance の再計算） | guard ごとの再計算（`sameSnapshot`） | 同上 |
| 実際の launcher の file | `src/runtime-validation-launcher.ts` | src の中に置けば、eim-v2 に入る | launcher を隔離 module として作る（R-A6）。launcher は `import.meta.url` から自分の path を得て、eim-v2 の entry の path と一致することを確かめる | 起動の直後 |
| host の Node.js の binary | `process.execPath` の file の SHA-256 と `process.version` | **いいえ**（`NODE_RUNTIME_PIN` は guest の archive の pin） | launcher が読む（O_NOFOLLOW、regular file）。Human が記録した値（新しい pin。HDR-26）と比べる | 起動の直後、S12 |
| Controller の入口の module | `src/runtime-validation-run.ts` | src の中なので eim-v2 に入る | — | eim-v2 と同じ |
| 実行時の依存の closure | verifier-core の src、`canonicalize`、workspace の link、lockfile | **はい**（eim-v2） | Node.js の組み込みの module は Node.js の binary に含まれる（上の行） | eim-v2 と同じ |
| guest Agent の digest | `guest-agent/` の 6 つの file | **はい**（`readGuestAgentTree`、readiness、guest の中の `sha256sum`） | — | Phase A、S9（install の後） |
| workload の digest | workload の file | 一部（`readRuntimeValidationWorkload` は readiness の path を読むが、file がない。HG-WP3-1） | WP6-10 で束縛する | Phase A、S9 |
| VM の構成の digest | 描画した構成、公開した file、Lima の instance の `lima.yaml`、list の構成 | 一部（束縛、`publishedDigest`、`createTrialVm` の read-back、`checkInstanceConfig`） | §4.2 の照合（WP6-5） | S6〜S8 |

**四つの層を分ける:**

| 層 | 何を言えるか | 言えないこと |
|---|---|---|
| code の integrity | disk の上の bytes が、署名した eim-v2 と一致した（確かめた時点で） | 読み込んだ code が、その bytes と同じであること。module は確かめる前に読み込まれる。読み込みの後に disk を戻されると検出できない |
| 実行環境の integrity | Node.js の binary の bytes と版が、記録した値と一致した。`execArgv` が空で、`NODE_OPTIONS` がない | 実行中の process の memory の中身。binary を exec と hash の間に差し替えられること |
| 起動の前提（T2） | 人間が決めた argv で起動した、という前提（L6） | code で証明できない |
| 同じ user の改ざん（T3） | 事後の照合（identity、digest、list）で検出できる場合がある | 防げない |

source の hash だけでは、実行された code の identity は証明できない。r3 の主張は「disk と環境が、確かめた時点で署名値と一致した」までで、
それより強い主張はしない。

## 4. 中断と recovery（Task 4）

共通の規則:
- 実行の authority の失効は即時に行う（lease を CLEANUP_ONLY にする）。
- cleanup の authority の範囲は、この run の ledger に CREATE の intent を書いた、一つの VM 名だけ。許す操作は次の 3 つ。
  - `limactl list --json`（引数なし）。
  - `limactl delete <その名前>`。
  - ledger と registry への、DELETE の intent と outcome と、閉じる記録の追記。
- create、start、copy、shell、構成の書き込み、guest channel は、CLEANUP_ONLY ではすべて拒否する。関係のない VM には、どの操作もしない。
- delete と、削除を確かめる listing は取り消せない（今の `lima-backend` の規則）。
- ledger の終わりの状態:
  - VM の記録がない run は、`closeRun` で `cleaned`（`NO_LEDGER_RECORDS`）として閉じられる（`run-registry.ts` 626〜640 で確かめた。r2 の V-P1-6 は解消）。
  - VM がある run は、`failed`（または `cancelled`）→ `cleaning` → `cleaned` か `recovery_required` に進む（`state-machine.ts`）。

| # | 場合 | 検出 | 実行の authority | 範囲を限った cleanup | cleanup の対象 | registry と ledger の最後の状態 | `RECOVERY_REQUIRED` の条件 | 残る evidence |
|---|---|---|---|---|---|---|---|---|
| I1 | SIGINT | launcher の handler（R-A6）が cancellation を立てる | 即時に失効 | 許す。二度目の signal は、cleanup の間は無視する（記録はする） | CREATE の intent の VM（ない場合はなし） | VM なし: `RUN_CLOSED cleaned`。VM あり: `cancelled → cleaning → cleaned` | 削除を確認できない | 中断の時刻、段階、receipt |
| I2 | SIGTERM | 同上 | 同上 | 同上 | 同上 | 同上 | 同上 | 同上 |
| I3 | process の突然の終了（SIGKILL、crash、電源） | process の中では検出できない。次の起動で、registry の `audit()`（`run_not_closed`、`run_needs_recovery`、lock が残る） | process とともに失われる | その process では不可能。recovery の入口（HDR-16）だけ | ledger の replay が示す、未解決の VM | `RUN_CLOSED` なし。ledger は途中の状態のまま。recovery で `CRASH_RECOVERY_OPENED → recovery_required → cleaned` と `RUN_RECOVERED` | 常に（recovery まで新しい run は始まらない） | disk の ledger、ownership journal、registry |
| I4 | registry の lock を失う | guard ごとの `isHeld()` が false。append の `#assertHeld` の例外 | 即時に失効 | **許さない。** ledger に intent を書けないので、write-ahead の規則を守れない | なし | `RUN_CLOSED` は書けない。ledger は最後の書き込みのまま | 常に | memory の receipt（HDR-06 の (b) なら raw） |
| I5 | 実行の途中で integrity が変わる（HEAD、eim-v2、Policy、launcher、Node.js の binary） | guard ごとの `snapshotExecutionContext` と、launcher と binary の再 hash | 即時に失効 | 許す（cleanup は起動時に確かめた code で動く。消すことが危険を減らす） | 同上 | `failed → cleaning → cleaned`。record は NOT_ACCEPTED（`integrity_changed_during_run`） | 削除を確認できない | 変わる前と後の digest |
| I6 | authorization の期限切れ（`notAfterEpochMs`、`runBudgetMs`） | guard ごとの時計の reading | 即時に失効 | 猶予の内だけ許す（HDR-21）。猶予を決めるまでは、delete を一度だけ試す | 同上 | `failed → cleaning → cleaned`、または `recovery_required` | 猶予を過ぎた。削除を確認できない | 時刻 |
| I7 | VM の作成の失敗 | create の exit、timeout、instance の directory と `lima.yaml` の不一致 | 即時に失効 | 許す（作られていなくても、確認の list で無いことを確かめる） | CREATE の intent の名前 | `failed → cleaning → cleaned` | 確認できない | create の結果、list |
| I8 | VM の起動の失敗 | start の exit、list の構成の不一致、base disk の不一致 | 即時に失効 | 許す | 同上 | 同上 | 同上 | 照合が失敗した field の名前と digest |
| I9 | guest transport の失敗 | channel の command の失敗、challenge の不一致、Agent の応答の parse の失敗、HDR-03 / HDR-04 の承認がない | 即時に失効。channel も失効 | 許す | 同上 | 同上 | 同上 | 生の応答（memory） |
| I10 | evidence の収集の失敗 | collector の receipt が欠ける、record を発行できない | — | 不要（S11 は済み） | — | `RUN_CLOSED cleaned`。record は発行しない | なし（結果は `FAILED_CLEANED_EVIDENCE_INCOMPLETE`） | 集めた receipt |
| I11 | VM の削除の失敗 | delete の exit、削除の 4 つの確認のどれかが欠ける | — | 決めた回数だけ再試行 | 同上 | `cleaning → recovery_required`、`RUN_CLOSED recovery_required` | 常に | delete と list の結果 |

**判断の理由:**
- **I4（lock の喪失）で cleanup を許さない:** ledger の write-ahead の順序を保証できないからである。VM が残る危険は、Human の recovery
  （HDR-16）で扱う。この判断を Human に確認する（HDR-29。新規）。
- **I1 と I2（signal）の扱い:** launcher が `process.on` を使う必要がある。これは R-A6 の規則の追加と、HDR-27 の決定に依存する。
  決まるまで、signal は I3（突然の終了）と同じ扱いになる。

## 5. WP6-1a と WP6-1b の仕様（Task 5。実装しない）

### 5.1 WP6-1a: transport の `REAL_GATED` と orchestrator の印の閉じ込め

**前提:**
- HDR-15r3（この r3 の承認）。
- boundary の規則の変更の別の review。
- 偽の `REAL_GATED` を使う試験の置き換えの承認（HDR-30。新規）。

**変える file と手順:**

| 順 | file | 変更 |
|---|---|---|
| 1 | `src/async-process-transport.ts` | private field `#authority: 'REAL_GATED' \| 'REAL_WITH_TEST_ADAPTER'` を加える。private constructor の引数で、`fromExecutionDecision` と `withTestAdapter` の中だけで決める。`static authorityOf(t: unknown)` は `#authority in t` の brand の検査で読む（Proxy、`Object.create`、コピーは false）。`#executionPermitted` は `this.#authority` を直接読む（`transportAuthorityOf(this)` をやめる）。`recordTransportAuthority` の import をやめる |
| 2 | `src/process-transport.ts` | 同じ形（`REAL_WITH_TEST_ADAPTER` だけ）。`REAL_GATED` は作らない（`sync_transport_retired` のまま） |
| 3 | `src/transport-authority.ts` | `recordTransportAuthority` を消し、`recordTestTransport(t)` を置く（TEST_DOUBLE だけ）。TEST の transport の記録は WeakMap のままにする（boundary 407 行の `new WeakSet<object>()` が 3 つ、の数を保つ）。`transportAuthorityOf` は view の module に移す。adapter と primitive の関数は今のまま |
| 4 | 新しい `src/transport-authority-view.ts` | `transportAuthorityOf(t)` = `AsyncRealLimaTransport.authorityOf(t) ?? RealLimaTransport.authorityOf(t) ?? testTransportAuthorityOf(t)`。`recordTestTransport` は、二つの class の `authorityOf` が値を返す object を拒否する（`transport_is_real_class`）。import するのは 3 つの module だけ（循環なし）。index からは export しない |
| 5 | `lima-backend.ts`、`measured-evidence.ts`、`smoke-one-vm.ts`、`execution-orchestrator.ts`、`async-execution-orchestrator.ts` | `transportAuthorityOf` の import 先を view に変える。`lima-backend.ts` の `realTransport: authority === 'REAL_GATED'` の行は変えない（async-binding 試験の 203 行） |
| 6 | `src/testing/transports-for-tests.ts`、`async-transports-for-tests.ts` | `recordTestTransport` を使う |
| 7 | `src/trusted-capabilities.ts` | `markProductionOrchestratorCapabilities` を消す。`ORIGIN` を分ける。`EXECUTION_ORIGIN`（`capabilityOrigin` はこれだけを読む）と、`TEST_ORCHESTRATORS`（`markTestOrchestratorCapabilities` だけが加え、`isTestOrchestratorCapabilities` が読む）。`productionExecutionCapabilities` と `issueTestExecutionCapabilities` の順は変えない（boundary 427、532 行） |
| 8 | `src/async-execution-orchestrator.ts` | `PRODUCTION_CAPABILITIES` は `Object.freeze({...})` の module の中の定数にする（export しない）。`orchestratorOrigin(caps)` = `caps === PRODUCTION_CAPABILITIES ? 'PRODUCTION' : isTestOrchestratorCapabilities(caps) ? 'TEST' : undefined`。123 行と 287 行で使う。225 行は今のまま |

**偽の `REAL_GATED` に依存する試験と、その置き換え:**

| 今の試験 | 今確かめていること | 置き換え（拒否の主張を弱めない） |
|---|---|---|
| `async-orchestrator.test.ts` 165〜169 | 偽の object に `REAL_GATED` を付けると、backend が `real_transport_not_authorized` で拒否する | (1) 偽の object に `REAL_GATED` を付ける方法がないこと（`recordTestTransport` の型と実行時の拒否、`transportAuthorityOf` が偽の object に `REAL_GATED` を返さないこと）。(2) `checkTransportAuthority` の `REAL_GATED` の分岐と、B2 の定数が false であることの静的な検査（source の文字列）。(3) `fromExecutionDecision` の拒否（今の試験）。`w.primitive.specs.length === 0` と `audit(w)` の空は、TEST_DOUBLE の偽の transport を同じ場所に渡す形で残す |
| `measured-evidence.test.ts` 79〜83 | 偽の `REAL_GATED` の object では `approved_os_process_adapter` などが missing | 同じ偽の object（印なし）と、TEST_DOUBLE の object で、同じ missing の集合が出ること。`instanceof AsyncRealLimaTransport` の検査が source に残っていることの静的な検査 |
| `measured-evidence.test.ts` 112〜113 | 偽の `REAL_GATED` の transport で、evidence class が measured にならない | 印なしと TEST_DOUBLE の transport で、measured にならないこと。evidence class の `REAL_GATED` の分岐が、`isEligibleMeasuredAssessment` を要求することの静的な検査 |

**限界:** 偽の `REAL_GATED` の状態そのものが作れなくなる。そのため、「その状態でも下流が拒否する」という振る舞いの試験は、
静的な検査に置き換わる。これは状態に到達できなくなった結果で、拒否の code は残る。Human の承認が要る（HDR-30）。

**boundary の規則の更新（同等か、より強い）:**

| 行 | 更新 |
|---|---|
| 340〜342 | `recordTestTransport` を呼べる file は `transport-authority-view.ts` と `src/testing/` だけ。`#authority` を付ける file は 2 つの transport の file だけ |
| 348〜350 | hidden の list に `recordTestTransport`、`transportAuthorityOf` を残す |
| 413〜414 | `process-transport.ts` に `'REAL_GATED'` の文字列がないこと（今より強い） |
| 433〜444 | `markProductionOrchestratorCapabilities` の項目を消す。`PRODUCTION_CAPABILITIES` が export されないことと、`orchestratorOrigin` の唯一の PRODUCTION の分岐を加える |

**受け入れ基準:**
- 任意の object に `REAL_GATED`、`REAL_WITH_TEST_ADAPTER`、本番の orchestrator の印を付ける公開関数がない。
- B2 の振る舞いは変わらない。
- pin した 2 つの試験の hash が変わらない。
- 試験の T1〜T14 と、mutation の M1〜M8（r2 の検証の報告 §6）が通る。

### 5.2 WP6-1b: config writer の authority の所有

**前提:**
- HDR-24（W-B の承認）と HDR-23（A の承認）。
- 4 つの試験の file の変更の承認（下）。

**A との両立:**
- factory（`[R]`）が `APPROVED` の集合を持ち、判断も `[R]`（readiness、entry）だけで行う。
- `[E]` の `config-writer-authority.ts` は、「backend が受け入れるか」だけを持つ（`TEST_DOUBLE` と `FACTORY`）。
- `[E]` は factory を import しない（R-A1）。

**変える file と手順:**

| 順 | file | 変更 |
|---|---|---|
| 1 | `src/config-writer-authority.ts` | `APPROVED_CONFIG_WRITERS` と `recordApprovedConfigWriter` を消す。`ConfigWriterAuthority = 'TEST_DOUBLE' \| 'FACTORY'`。`recordFactoryConfigWriter` と `recordTestConfigWriter` は排他 |
| 2 | `src/runtime-validation-config-writer.ts` | module の中の `APPROVED_RUNTIME_VALIDATION_WRITERS`（WeakSet）。本番の open（実際の `checkPrivateRuntimeRoot` の後）で、factory が自分で作った wrapper にだけ加える（`.add(` は一か所）。同じ wrapper に `recordFactoryConfigWriter`。読み取りだけの `isApprovedRuntimeValidationConfigWriter(w)` を export |
| 3 | `src/lima-backend.ts` | provenance に `configWriter`（参照）を加える。`configWriterAuthority` は `'FACTORY'` を返しうる。`instanceConfigBindingRules` の `writerAuthority === undefined` の規則は変えない |
| 4 | `src/runtime-validation-readiness.ts` | `p.configWriterAuthority !== 'APPROVED'` を `!isApprovedRuntimeValidationConfigWriter(p.configWriter)` に置き換える。basis の文字列 `no approved VM config writer` と、実 transport の検査の後という順序は保つ |
| 5 | `src/runtime-validation-entry.ts` | `checkVmCreationBinding` の同じ置き換え。rule の文字列 `config_writer_not_approved` は保つ。`admitRuntimeValidation` の本文には触れない（pin した試験 169〜174） |
| 6 | 順序の制約 | WP6-4 で factory が entry（lease）を import するようになる前に、`checkVmCreationBinding` を run の module に移す（R-A7。entry → factory → entry の循環を避ける） |

**変更が要る security の試験（4 つの file）と、その方針:**

| file と行 | 今の検査 | 置き換え（同等か、より強い） |
|---|---|---|
| `test/stage2b-config-writer.test.ts` 237〜244 | `recordApprovedConfigWriter(testWriter)` の例外、`{}` の承認と TEST の登録の排他 | test の writer、`{}`、コピー、Proxy のどれも `isApprovedRuntimeValidationConfigWriter` が false。`recordFactoryConfigWriter` と `recordTestConfigWriter` の排他 |
| `test/stage2b-identity-binding.test.ts` 285〜288 | `APPROVED_CONFIG_WRITERS.add(` と `recordApprovedConfigWriter(` の file の位置 | `APPROVED_RUNTIME_VALIDATION_WRITERS.add(` は factory の本番の open の中に一か所だけ。`recordFactoryConfigWriter(` は factory だけ |
| `test/stage2b-async-binding.test.ts` 182〜183、199〜202 | entry と readiness の `configWriterAuthority !== 'APPROVED'` の文字列と順序 | `isApprovedRuntimeValidationConfigWriter` の文字列と、同じ順序（実 transport の検査の後） |
| `test/boundary.test.ts` 864〜875 | `recordApprovedConfigWriter` を呼ぶのは factory だけ。src のどこも factory を import しない | `APPROVED_RUNTIME_VALIDATION_WRITERS.add(` は factory の本番の open の中だけ。factory を import してよいのは readiness と entry（WP6-4 から run）だけで、どれも `[R]`。package の entry から factory に届かない（今と同じ） |

**必要な Human の決定:**
- HDR-24（W-B の採用と時期）。
- 4 つの試験の変更を、Verifier / 契約の変更として別に review すること。

## 6. 敵対的な自己 review（Task 6）

| # | 攻撃・状況 | r3 の対処 | 残る問題 | 重大度 |
|---|---|---|---|---|
| A1 | 本番の authority の偽造（object の偽造） | 印はすべて、持ち主の module の WeakSet か、class の private field。印を付ける公開関数は WP6-1a / 1b で消す | `DELEGATED` と `TEST_DOUBLE` は誰でも付けられる（どちらも権限を持たない） | P2 |
| A2 | TEST_DOUBLE の昇格 | TEST と PRODUCTION の集合は排他で、移す関数はない。TEST の envelope は本番の root を開けない。TEST の lease の receipt は本番の検査に通らない | — | 解消 |
| A3 | 任意の呼び出し元 | authority は導出だけ（署名 → 検証済みの envelope → registry → grant → GO → admission → lease → receipt） | 連鎖の根は、`TRUSTED_OPERATION_KEYS` の鍵の秘密鍵を Human が守ること（L4） | 前提 |
| A4 | import の順序の攻撃 | first-claim をやめた。module の読み込みの時に何かを登録する仕組みはない | — | 解消 |
| A5 | 循環 import | R-A7。既にある entry ↔ acceptance の循環は残る（呼び出しの時だけ）。run-registry → authorization は、authorization が run-registry を型だけ import するので、実行時の循環ではない | 既にある循環は WP6-10 で外すかを決める（HDR-17） | P2 |
| A6 | lock の喪失 | I4: 実行を止め、cleanup もしない | VM が残りうる。Human の recovery が要る（HDR-16、HDR-29） | P1 |
| A7 | 古い authorization | envelope の検証、admission、S3〜S9 の guard で時刻を再検査する。envelope は一度だけ使える | 時計の正しさは HP-03-a の前提 | P2 |
| A8 | runtime の binary の変更 | 起動の直後と S12 で hash し、記録した値と比べる | exec と hash の間の差し替えは検出できない（T3） | P2 |
| A9 | launcher の変更 | launcher は src の中なので eim-v2 に入り、guard ごとに再計算する | 読み込んだ code と disk の TOCTOU（§3） | P2 |
| A10 | cleanup の capability の悪用 | CLEANUP_ONLY は、list と、記録した一つの名前の delete だけ。argv は ledger の intent の名前から組み立てる | 同じ user が、同じ名前の VM を作成と確認の間に作ること（T3） | P2 |
| A11 | B2 の gate の迂回 | B2 の定数、鍵、`PrivateRunRegistry.open`、orchestrator の本番の capability は変えない。`DELEGATED` は B2 で measured にも本物にもならない。RV の registry の経路は、本番の RV envelope を要求する | `DELEGATED` の transport が B2 の **試験** の経路の `bindPostRunCore` で `synthetic` と分類される（本番の経路には来ない） | P2 |
| A12 | Policy 違反 | 実行に要る未決の項目（C2、C3、C4、C5、C6、C12、C13、HDR-28）は、決まるまで code にしない | **実行を有効にするには、Policy の決定が残る** | P0（実行に対して）。WP6-1a / 1b に対してはなし |
| A13 | 同じ process の任意の code | 防げない（HDR-18） | 受け入れるかどうかが決まっていない | P0（実行に対して） |
| A14 | package の entry から届く module の増加 | R-A2、R-A3 で固定する | closure の内容は、実装の WP の試験で確かめる必要がある（この作業では実行していない） | P1 |
| A15 | registry の初期化の鶏と卵 | HDR-28 の (a) | Policy の文言の解釈 | P1 |

**結論:**
- WP6-1a と WP6-1b に対する P0 は残らない。
- 実行を有効にすることに対しては、P0 が残る（A12 の Policy の決定、A13 の限界の受け入れ）。そのため、実行は NO-GO のままにする。

## 7. 実装の順序（r2 §8 を置き換える）

| WP | 前提 | 内容 | Human Gate |
|---|---|---|---|
| WP6-1a | HDR-15r3、HDR-30 | §5.1 | L2、boundary の規則の別の review |
| WP6-1b | HDR-23、HDR-24 | §5.2 | L2、4 つの試験の変更の別の review |
| WP6-2 | WP6-1a | run lease（entry の中）、admission の消費 | L2 |
| WP6-3 | HDR-01、HDR-07 | Phase A と PRECHECK。readiness は backend を受けるが使わない（pin した 65、130 行） | L2 |
| WP6-5R | HDR-22、HDR-28 | §2 の RV の registry の authority（`runtime-validation-authorization.ts` の envelope の検証、`run-registry.ts`、`private-ledger-store.ts`）。初期化の入口は HDR-28 の後 | L2、R-A2 と R-A3 の review |
| WP6-4 | WP6-2、WP6-3、HDR-02、HDR-23 | `DELEGATED` の印。`RvLimaTransport`（fake の adapter だけ）。`checkVmCreationBinding` を run の module に移す。lease の下の writer の open。消さない reconcile | L2 |
| WP6-5 | WP6-4、HDR-11 | 作成、起動、構成の照合（S7、S8） | L2 |
| WP6-6 | WP6-5、HDR-03、HDR-04、HDR-05 | OS の adapter（R-A4）、guest channel | L2、Policy の決定 |
| WP6-7 | WP6-6 | collector、record の issuer、一度だけの acceptance | L2 |
| WP6-8 | WP6-7、HDR-21、HDR-29 | 時間、CLEANUP_ONLY、I1〜I11 | L2 |
| WP6-9 | WP6-2〜8、HDR-17、HDR-25、HDR-26、HDR-27 | launcher（R-A6）、run の流れ（無効のまま） | L2、boundary の別の review |
| WP6-R | WP6-9、HDR-16 | recovery の入口（削除と確認だけ） | L2 |
| WP5b | WP6-9、HDR-06、HG-WP5-1 | raw と summary の保存 | L2 |
| WP6-10 | 全部、HDR-08、HDR-09、HDR-19、L3 | pin の更新、Agent、workload、本番の認可の有効化 | L3 |
| WP1b、L4〜L6 | WP6-10 | 鍵の登録（run の直前）、準備、署名、起動 | Human |

## 8. 更新した Human Gate の登録簿

| ID | 内容 | 重大度 | 状態 |
|---|---|---|---|
| HDR-15r3 | この r3 の承認 | P0（WP6-1a の前提） | 未決 |
| HDR-18 | 同じ process の任意の code は防げない、という限界と T1〜T3 の受け入れ | P0（実行） | 未決 |
| HDR-22 | RV 専用の registry の authority（§2）の承認。`runtime-validation-authorization.ts` に関数を加えることが、どの例外の範囲に入るか | P0（実行） | 未決 |
| HDR-23 | Architecture A の承認と、boundary の規則の追加（R-A1〜R-A8） | P0（WP6-1b、WP6-4 の前提） | 未決 |
| HDR-24 | WP6-1b の W-B と時期 | P1 | 未決 |
| HDR-25 | launcher を src の中の隔離 module にすること（R-A6） | P0（実行） | 未決 |
| HDR-26 | host の Node.js の binary の SHA-256 と版を、Human が記録して pin すること | P1 | 未決 |
| HDR-27 | signal の扱い（I1、I2）と、launcher の `process.on` | P1 | 未決 |
| HDR-28（新規） | registry の初期化の authority（(a) 人間が起動する、空の directory だけの初期化の入口、または (b) 署名した初期化） | P1 | 未決 |
| HDR-29（新規） | lock を失ったとき（I4）に cleanup をしない、という方針 | P1 | 未決 |
| HDR-30（新規） | 偽の `REAL_GATED` の振る舞いの試験を、偽造できないことの試験と静的な検査に置き換えること | P1（WP6-1a の前提） | 未決 |
| HDR-02、03、04、05、06 | RV 専用の authority の Policy、OS の primitive、guest への配置、外側の VM の network、raw の保存 | P0（実行） | 未決 |
| HDR-01、07〜14、16、17、19、21 | r2 §10 のまま | — | 未決 |
| HG-WP0〜WP7、HG-WP5-1〜5 | 前の登録簿のまま | — | 未決 |
| P2-6 | `tools/prep/ci.mjs` がときどき失敗する | P2 | **未解決。** timeout は変えていない |

## 9. GO / NO-GO の推奨

| 対象 | 推奨 | 条件・理由 |
|---|---|---|
| WP6-1a | **条件付きの GO** | HDR-15r3 と HDR-30 の承認、boundary の規則の別の review。新しい発行者を作らず、B2 の振る舞いを変えず、pin した試験に触れない |
| WP6-1b | **条件付きの GO** | HDR-23 と HDR-24 の承認、4 つの試験の変更の別の review |
| WP6-2、WP6-3 | WP6-1a の後に判断 | HDR-01、HDR-07 |
| WP6-5R（registry） | HDR-22、HDR-28 の後 | 例外の path の中の変更 |
| WP6-4 以降 | NO-GO | 前の WP と、§8 の決定の後 |
| 実行（L5、L6） | **NO-GO** | 実行に対する P0（A12、A13）が残る。Phase A の GO は UNREACHABLE のまま |

この作業は設計の文書だけで終える。WP6-1a、WP6-1b、それ以降の実装には、Human の許可なしに進まない。

## 10. 調べた file と、変えた file

**調べた file（読み取りだけ。r2 の検証の報告の一覧に加えて）:**
- `src/run-registry.ts`（checkRoot、closeRun、記録の種類）、`src/private-ledger-store.ts`、`src/state-machine.ts`、`src/ledger.ts`（最後の状態）。
- `src/code-integrity.ts`（`readGitHead`、`snapshotExecutionContext`、`INTEGRITY_SOURCE_TREES`）、`src/lima-backend.ts`（`BACKEND_VIEWS`、`checkTransportAuthority`、`instanceConfigBindingRules`）。
- `src/candidate-run-authorization.ts`、`candidate-guest-agent.ts`、`candidate-integrity.ts`、`candidate-invocation.ts`、`resource-invariant.ts`、
  `policy.ts`、`human-authorization.ts`、`runtime-pin.ts` の import。
- `test/boundary.test.ts`（294、340〜350、404〜414、426〜446、518〜535、857〜875 行）、`test/stage2b-async-binding.test.ts`（176〜205 行）、
  `test/stage2b-entry-admission.test.ts`（65、114〜137、169〜174 行）。

**変えた file:**
- この文書 `docs/design/core/stage2/stage2b-wp6-0-r3-architecture.md`（新規）。
- `docs/worklog/current.md`（gitignore の対象）。

code、Policy、pin した試験、B2 の共有の gate、Studio、Candy、B1 の evidence は変えていない。
