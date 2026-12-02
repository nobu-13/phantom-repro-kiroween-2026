# Stage 2B WP6-0 r4 最終 Human Review package（設計だけ・未実装・未実行）

| 項目 | 値 |
|---|---|
| 基準の commit | `24c264c15255f26e4dd84f26d53dcc29ee04a963`（WP6-0 r3 architecture closure） |
| branch | `feat/task-b-b2-entry-closure` |
| Human Decision | HD-0001（`Execution-Authorized: NO`） |
| Policy の SHA-256 | `24366323ad6cbc0e47102ae1cd47e3c1dd281b47b93a8c4e433d5e3bff701755`（照合して一致。変更しない） |
| pin した試験 | `stage2b-entry-admission.test.ts` = `7183ddaf…a6a1c3`、`stage2b-refusal-boundary.test.ts` = `0bb18d1a…97a7a88`（照合して一致。変更しない） |
| 方法 | source を読むこと、文字列の検索、読み取りだけの import graph の計算、純粋関数への合成入力の自己試験（§1） |
| 変更 | この文書を追加しただけ。code、試験、Policy、pin、B2 の共有の gate、Studio、Candy、B1 の evidence は変えていない |

**r3 との関係:** この文書は `stage2b-wp6-0-r3-architecture.md` を置き換えない。r3 の §2.5（HDR-28）、§5（WP6-1a / WP6-1b）、§6（自己 review）、§8（登録簿）、§9（GO / NO-GO）を、source との照合の結果で更新する。r3 のほかの節は、ここで直した点（§2.2、§3 の R4-C1〜C12）を除いて残す。

---

## 0. 結論

| 対象 | 判断 | 一行の理由 |
|---|---|---|
| HDR-28（registry の初期化） | **推奨: A（Human が起動する、空の registry の初期化）。状態は未決** | B は署名した新しい operation が要り、Policy の改訂が必要。A は今の例外の文言（「explicit one-time CLOCK_INITIALIZED」）に入ると読めるが、その解釈（HDR-28-P）と、新しく見つけた HDR-31 の決定が先に要る |
| HDR-31（新規、P0: 実行に対して） | registry の置き場所が private root の closed layout と両立しない | `PrivateRunRegistry` は root の直下に `registry.jsonl` などを作る。`checkPrivateRuntimeRoot` は直下に 5 つの directory しか許さない。readiness は registry の root と署名した root の一致を要求する（§2.2） |
| WP6-1a | **条件付きの GO**（§9.1） | r3 の仕様は source と一致する。ただし R4-C1〜C5 の補正が要る |
| WP6-1b | **条件付きの GO**（§9.2） | W-B は module graph と両立し、新しい循環を作らない。ただし r3 の W-B は writer の参照を公開 API に出すので、W-B′（§6.3）を推奨する |
| 実行（Phase A、L5、L6） | **NO-GO**（§10） | 鍵が空、定数が false、HD-0001 は実行を許可していない。加えて HDR-31 のため、鍵があっても readiness は GO にならない |

WP6-1a、WP6-1b の実装は始めていない。この package の review の後も、Human の明示の許可がなければ始めない。

---

## 1. 確かめた事実（Evidence）

**環境:** macOS（darwin）、zsh、Node.js v26.8.1、作業 directory `~/Desktop/AWS/phantom-repro`。対象は `packages/runner-controller/src`、`test`、`docs/design/core/stage2`、`prep-policy.json`、`tools/prep/check.test.mjs` の pin の定数だけ。private root、`.phantom-private`、環境変数、鍵は読んでいない。

| # | 何を | command（要約） | 終了 code | 結果 |
|---|---|---|---|---|
| E1 | 基準の commit | `git rev-parse HEAD` | 0 | `24c264c1…` で一致 |
| E2 | Policy の hash | `shasum -a 256 prep-policy.json` | 0 | `24366323…` で一致 |
| E3 | pin の hash | `shasum -a 256` を pin した 2 file に | 0 | `tools/prep/check.test.mjs` 1733、1736 行の値と一致 |
| E4 | 今の import graph | `node -e`（`src` の static import を正規表現で読む。書き込みなし） | 0 | package の entry から届かない module の一覧、importer の一覧、循環は `runtime-validation-entry ↔ runtime-validation-acceptance` の一つだけ |
| E5 | 提案の import の追加の模擬 | `node -e`（E4 の graph に提案の辺を足して、強連結成分と到達を計算） | 0 | §5.4、§6.2 の表 |
| E6 | closed layout と registry の file | `node --input-type=module`（`classifyPrivateRuntimeRoot` に架空の path の facts を渡す） | 0 | layout だけ: `[]`。layout と registry の file: `["private_root_unexpected_entry"]`。空の root: 5 つの `*_missing` |
| E7 | `Object.create` の transport | `node --input-type=module`（`assessMeasuredEvidence({ transport: Object.create(AsyncRealLimaTransport.prototype) })`） | 0 | `TypeError: Cannot read private member #classifications …`。NOT_VERIFIED を返さずに例外になる |

**E6、E7 は合成の観測であって、実測の Evidence ではない。** 純粋な関数と、file を書かない関数に架空の値を渡しただけである。

**NOT_RUN:** `npm test`、`npm run typecheck`、`tools/prep/check.mjs`、`check.test.mjs`、`ci.mjs`、mutation、VM、Lima、network、guest、workload。WP6-1a / 1b の受け入れ基準（§9）では、これらの実行を実装の WP の中で要求する。

---

## 2. HDR-28: registry の初期化（Task 1）

### 2.1 依存の事実（source）

| 事実 | 場所 |
|---|---|
| 署名する payload の期待値に `registryAnchor: state.anchor` が入る。registry は署名より前に初期化されていなければならない | `runtime-validation-authorization.ts` 142 行 |
| r3 の RV の経路は、本番の検証済みの envelope がないと本番の root を開かない | r3 §2.3 |
| 今の `PrivateRunRegistry.open` は、test root でない root を `production_private_ledger_write_not_authorized` で拒否する | `run-registry.ts` 126〜136 行（`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED` は `private-ledger-store.ts` 28 行で false） |
| `initializeClock` は既にある。初期化済みなら `clock_already_initialized`。replay も二度目の `CLOCK_INITIALIZED` を `registry_clock_reinitialized` で拒否する | `run-registry.ts` 473〜484 行、196〜200 行 |
| `initializeClock` は **どの発行済みの reading も受ける**（`isIssuedHostClockReading`）。test の adapter の reading も含む | `run-registry.ts` 475 行、`host-clock.ts` の `ISSUED` |
| 本番の reading の印は `host-clock-source.ts` にだけある。`[E]` の module はこれを import できない | `host-clock-source.ts` 33〜43 行、`boundary.test.ts` 856〜858 行 |
| `index.ts` は `export * from './run-registry.ts'`。`run-registry.ts` に足した export は、自動で package の公開 API になる | `index.ts` 111 行 |
| lock は `O_CREAT \| O_EXCL` で、token を書いた file。自動では壊さない（`breakStaleRegistryLock` は operator 用） | `run-registry.ts` 6、22〜24、322〜335 行 |

### 2.2 新しい所見 HDR-31: registry の置き場所と closed layout の矛盾（P0、実行に対して）

| 規則 | 場所 |
|---|---|
| private root の直下に許すのは `configs`、`ledger`、`raw`、`registry`、`stage` の 5 つの 0700 directory だけ。ほかの entry は `private_root_unexpected_entry` | `private-runtime-root.ts` 14、85〜91 行 |
| `PrivateRunRegistry` は、渡された root の直下に `registry.jsonl`、`registry.lock`、`clock-head-<seq>`、`runs/` を作る | `run-registry.ts` 6〜8、51〜53、327、346、364 行 |
| readiness の `nonce_registry` は `registry.root === 署名した privateDataRoot` を要求する | `runtime-validation-readiness.ts` 200 行 |
| readiness の `private_root` は、署名した privateDataRoot に `checkPrivateRuntimeRoot` を当てる | `runtime-validation-readiness.ts` 244〜255 行 |
| pin した試験は、署名した root と registry の root が同じであることを前提にする（`signedRootIsRegistryRoot: true`、`nonce_registry` が VERIFIED） | `stage2b-entry-admission.test.ts` 115〜124 行 |

**結果（E6 で合成の観測）:** 同じ root で `nonce_registry` と `private_root` を同時に VERIFIED にすることはできない。鍵を登録し、r3 §2 の RV の経路を実装しても、readiness は GO にならない。r2 の V-P0-2（共有の定数）とは別の原因である。r3 §2.3 の手順 3（「registry の root に `checkPrivateRuntimeRoot` が空」）も、同じ理由で成り立たない。

**選択肢（Human の決定。WP6-1a / 1b には関係しない）:**

| | (i) registry を `<privateDataRoot>/registry` に置く | (ii) closed layout を広げ、root の直下の registry の file を許す |
|---|---|---|
| 変える所 | readiness 200 行の比較を `<root>/registry` に。r3 §2.3 の root と ledger の path | `private-runtime-root.ts` の layout と規則（H-04 の決定の変更） |
| pin した試験 | `stage2b-entry-admission.test.ts` 115〜124 行が変わる。pin の hash の更新（L3） | 変わらない |
| 安全性 | closed layout はそのまま。registry は自分の 0700 directory に閉じる | 直下に許す entry が増える。lock と head の名前の規則を layout の検査に入れる必要がある |
| 推奨 | **(i)**。`registry` の directory は、もともとこの用途のために layout にある | — |

HDR-31 が決まるまで、HDR-28 の A の前提（どの directory が空であるべきか）も決まらない。以下の A の仕様は (i) を前提に書き、(ii) の場合の違いを括弧に記す。

### 2.3 A と B の比較

- **A:** Human が Terminal で起動する初期化の入口。空の registry の directory だけを受け、`CLOCK_INITIALIZED` と clock head を作り、anchor を表示して終わる。署名を使わない。
- **B1:** 初期化専用の署名した envelope（新しい operation、例えば `REGISTRY_BOOTSTRAP`）。
- **B2:** 署名を使わない、初期化専用の capability を隔離 module が発行する。

B2 の authority の根は「Human が起動した」ことだけで、A と同じである。違いは module が一つ増えることだけなので、以下では B1 を B として比べる。

| 観点 | A | B（B1） |
|---|---|---|
| 今の Policy との両立 | 解釈で両立しうる（§2.5）。`production_private_ledger_write` の例外の文言が「explicit one-time CLOCK_INITIALIZED」を挙げ、`run-registry.ts` が例外の path に入っている。入口の module と host の時計の使用は、例外の文言の解釈が要る（HDR-28-P） | **両立しない。** `trusted_human_key_enablement` の例外は鍵の operations を「exactly [RUNTIME_VALIDATION_1VM]」に限る。新しい operation の鍵の scope は Policy の改訂が要る。RV の鍵で別の payload に署名するのは `runtime_validation_authorization_reuse`（Denied）に当たりうる |
| private root の所有と symlink | 既存の `checkRoot`（絶対 path、正規化、所有者、0700、`realpath` の一致、repository との重なり）と、`checkPrivateRuntimeRoot` の root の規則を、registry の directory と privateDataRoot に当てる | 同じ検査が要る。署名は path を束縛するが、所有と symlink の検査は代わりにならない |
| clock の anchor の生成と永続化 | 既存の `initializeClock` の仕組み（`randomUUID` の instance、`#append` の fsync、`clock-head` の `O_EXCL` と fsync、directory の fsync）。加えて reading が本番の reading であることを入口で要求する | 同じ仕組み。署名は anchor の生成を変えない（anchor は署名の後にできる） |
| replay と integrity | 既存の hash の連鎖、head の anchor と seq の照合（`clock_registry_replaced`、`clock_registry_truncated`、`clock_head_lagging`） | 同じ |
| 二度目の初期化の拒否 | directory が空でなければ拒否。replay と `initializeClock` の二重の拒否も残る。別の空の directory での初期化は防がないが、その anchor は Human が署名しない限り何の意味も持たない | nonce を消費する registry がまだないので、単一使用は「directory が空」の条件に帰着する。結果は A と同じ |
| crash と途中の初期化 | 途中の状態は修復しない。その directory は捨てる（§2.4.3）。署名の前なので、捨てても失うものがない | 同じ。加えて、使えなくなった bootstrap の envelope の扱いが要る |
| 実行の authorization との分離 | 入口は nonce を消費せず、run を始めず、ledger store を開かず、transport、Lima、backend、OS の module を import しない（静的な規則で固定）。anchor は、Human が署名して初めて RV の authorization に使われる | 二つ目の署名した operation が生まれるので、鍵の scope の取り違えという新しい危険が増える |
| 既存の承認済み API で足りるか | **足りない。** `open` は本番の root を拒否する。`initializeClock` は本番の reading を区別しない。新しい関数が `run-registry.ts` に一つ要る（§2.4.1） | **足りない。** 加えて、新しい operation の検証器と payload の schema が要る |

**推奨: A。** B は Policy の改訂が要るのに、二度目の初期化の拒否も crash の扱いも A より強くならない。B が加えるのは「初期化した directory を Human の鍵に結び付ける」ことだけで、その束縛は後の RV の署名（`privateDataRoot` と `registryAnchor`）が既に与える。

### 2.4 A の仕様（実装しない）

#### 2.4.1 module と関数

| file | 内容 | 層 |
|---|---|---|
| `src/run-registry.ts`（例外の path） | `bootstrapRuntimeValidationRegistry({ registryRoot, privateDataRoot, repositoryRoot, reading })` を加える。`PrivateRunRegistry` の module の中の構築 token で instance を作り、下の手順を行い、lock を外し、`{ anchor, instance, wallEpochMs, uncertaintyMs }` を返す。返した後に instance は使えない（閉じている） | `[E]`（`run-registry.ts` は package の entry から届く） |
| `src/index.ts` | `export * from './run-registry.ts'` を名前の列挙に変え、`bootstrapRuntimeValidationRegistry` と、r3 の `openForRuntimeValidation` を出さない（R4-C9） | `[E]` |
| `src/runtime-validation-registry-bootstrap.ts`（新規） | `readProductionHostClock()` で reading を取り、`isProductionHostClockReading` を確かめ、privateDataRoot に `checkPrivateRuntimeRoot` を当て、root の規則（`private_root*`）だけが空であることを確かめ、上の関数を呼ぶ | `[R]` |
| `src/runtime-validation-bootstrap-launcher.ts`（新規、HDR-28-L） | `process.argv` から privateDataRoot だけを受け、bootstrap の module を呼び、anchor と時刻を表示する。importer なし | `[I]` |

**HDR-28-L（未決）:** 初期化の入口を、r3 の RV の launcher（R-A6）の一つの mode にするか、別の launcher にするか。

| | RV の launcher の mode | 別の launcher（推奨） |
|---|---|---|
| `process.` を使う module | 一つのまま（R-A6 のまま） | 二つになる（R-A6 の改訂） |
| 実行との分離 | launcher の static import に RV の run の module が入る。読み込むだけで何も起きないが、同じ file に二つの mode がある | bootstrap の launcher の import を、bootstrap の module、`host-clock-source.ts`、`run-registry.ts`、`lima-host-checks.ts` だけに静的に限れる |

#### 2.4.2 前提と手順

前提（どれか一つでも欠けたら拒否し、何も書かない）:
1. privateDataRoot に `checkPrivateRuntimeRoot` を当てて、`private_root` で始まる rule が一つもない（5 つの layout の directory を Human が作っておく）。
2. registryRoot は `<privateDataRoot>/registry` と完全に一致する（(ii) の場合は privateDataRoot そのもの）。`checkRoot` の共通の検査（test root の条件を除く）を通る。
3. registryRoot の entry の数が 0（(ii) の場合は、5 つの layout の directory のほかに entry がない）。
4. reading は `isProductionHostClockReading` が true（bootstrap の module で確かめる）。`run-registry.ts` の中では、今と同じく `isIssuedHostClockReading` を確かめる。

手順（順序を固定する）:

| 段 | 操作 | 永続化 |
|---|---|---|
| B1 | `registry.lock` を `O_WRONLY \| O_CREAT \| O_EXCL \| O_NOFOLLOW`、0600 で作り、token を書く | fsync |
| B2 | registryRoot の entry が lock だけであることを確かめ直す（前提 3 と B1 の間の差し替えの検出） | — |
| B3 | `registry.jsonl` を `O_EXCL` で空の file として作る | — |
| B4 | `CLOCK_INITIALIZED`（seq 0）を追記する（既存の `#append`） | fsync、size の照合 |
| B5 | `clock-head-000000000000` を `O_EXCL` で書く（既存の `#writeClockHead('init')`） | fsync、directory の fsync |
| B6 | `runs/` を 0700 で作る | directory の fsync |
| B7 | strict の mode で replay し直す: record は一つだけ、kind は `CLOCK_INITIALIZED`、head はその record を指す、lock は自分の token | — |
| B8 | lock を外す | directory の fsync |
| B9 | anchor、instance、`wallEpochMs`、`uncertaintyMs`、registryRoot を返す。launcher はこれだけを表示する | — |

してはいけないこと（静的な規則で固定する。R-B1〜R-B4、§8）:
- nonce の消費、`beginRun`、ledger store を開くこと、`closeRun`、recovery。
- transport、Lima、backend、OS の binding、config writer の import。
- 既存の registry の修復（`TAIL_REPAIRED`、head の修復）。

#### 2.4.3 crash と途中の状態

方針: **bootstrap は修復しない。** 途中の状態の directory は使わず、Human が新しい空の directory で始め直す。Runner は directory を消さない（`DIRECTORY_CLASSES.PRIVATE_DATA_ROOT.cleanup`）。署名の前なので、捨てた directory の anchor は誰にも使われない。

| crash の位置 | 残る状態 | 次の起動で何が起きるか | Human の操作 |
|---|---|---|---|
| B1 の後 | lock だけ | bootstrap: 前提 3 で拒否。`open`: `registry_locked` | directory を捨てる |
| B3 の後、B4 の前 | lock と空の registry | 同上 | 同上 |
| B4 の途中 | 途切れた一行 | bootstrap: 前提 3 で拒否（修復しない） | 同上 |
| B4 の後、B5 の前 | 初期化済み、head なし | bootstrap: 拒否。`open` の repair の mode: `clock_head_missing` | 同上 |
| B5〜B7 の間 | 初期化済み、head あり、`runs/` なしか、lock が残る | bootstrap: 拒否。anchor は表示されていない | 同上 |
| B8 の後、B9 の表示の前 | 完成しているが、Human は anchor を見ていない | bootstrap: 拒否 | 同上（表示を見ていない anchor には署名しない） |
| lock を失った（他の process が lock を壊した） | `#assertHeld` が `registry_lock_lost_or_taken` | bootstrap は拒否して終わる | 同上 |

#### 2.4.4 残る限界

| 限界 | 重さ | 理由 |
|---|---|---|
| 同じ user が、bootstrap の前に別の registry を作っておく | P2 | anchor は Human が表示を見て署名する。署名した anchor と開いた registry の anchor の照合（r3 §2.3 の手順 5）が、取り違えを拒否する |
| 同じ process の code が `bootstrapRuntimeValidationRegistry` に test の reading を渡す | P2 | `run-registry.ts` は本番の reading を区別できない（boundary の規則で `host-clock-source.ts` を import できない）。高すぎる時刻は以後の reading をすべて `clock_rollback_detected` にする（拒否側に倒れる）。低すぎる時刻は、最初の本番の観測までの間だけ巻き戻しの検出を弱める。署名の発行時刻と有効期間の検査は、authorization の時点の本番の reading で行われるので残る |
| 初期化の時点で既に間違っている時計 | P2（既知） | HP-03-a の前提（`host-clock.ts` の冒頭の注記） |

### 2.5 A の Policy との両立

| A の要素 | 関係する Policy の項目 | 判断 |
|---|---|---|
| `run-registry.ts` の新しい関数 | `production_private_ledger_write` の例外（allowed: `private_data_root_configuration`、path に `run-registry.ts`、文言に「explicit one-time CLOCK_INITIALIZED」） | 文言に入る。ただし文言の「of RUNTIME_VALIDATION_1VM runs」が、run の前の初期化を含むかは Human が確かめる |
| bootstrap の module と launcher | `runner_controller_integration` の例外（「Only the RUNTIME_VALIDATION_1VM entry, its deterministic synthetic workload … and non-executing tests」） | **解釈が要る。** 初期化の入口が「RUNTIME_VALIDATION_1VM の entry」に入るか |
| 本番の時計の reading の使用 | `trusted_wall_clock_enablement` の例外（「to the host-clock adapter of RUNTIME_VALIDATION_1VM authorizations」） | **解釈が要る。** registry の high-water mark は RV の authorization の時計の検査の一部なので、入ると読める |
| `index.ts` の export の変更 | `packages/runner-controller/**` | 入る |
| boundary の規則の追加 | Verifier / 契約の変更（01-boundaries） | 別の review |
| Human が bootstrap を実行すること | child_process、Lima、VM、network、guest は使わない。ただし HD-0001 は `Execution-Authorized: NO` | **新しい Human Decision が要る**（初期化だけの実行の許可）。Policy の改訂ではない |
| 鍵、署名 | 使わない | `trust_anchor_or_signing_key_generation` に触れない |

**HDR-28 の状態:** A は Policy の改訂なしで成り立ちうるが、上の 3 つの解釈（HDR-28-P）と、HDR-31、初期化の実行の Human Decision が決まるまで **未決** とする。Human が解釈を否定した場合は、A も B も新しい Policy の authorization が要ることになる。そのときは HDR-28 を **unresolved** とし、NO-GO を保つ。どちらの場合も、この作業は bootstrap を実装せず、Policy も変えない。

---

## 3. P0 / P1 / P2 の登録簿（更新）

### 3.1 r3 への補正（R4-C）

| ID | r3 の箇所 | 補正 | 根拠 |
|---|---|---|---|
| R4-C1 | §5.1 手順 7 | `run-permit.ts` も `capabilityOrigin` を使う（45 行、recovery の permit）。`EXECUTION_ORIGIN` に分けた後も、この行の文字列と意味は変えない。分けることで、orchestrator の印を付けた object が recovery の permit の条件を満たす取り違えがなくなる | `run-permit.ts` 44〜49 行、`boundary.test.ts` 545 行 |
| R4-C2 | §5.1 手順 8 | `orchestratorOrigin` は `const PRODUCTION_CAPABILITIES` より **前に** 置く。`boundary.test.ts` 418〜421 行は、`const PRODUCTION_CAPABILITIES` から `export function executeOneVmSmokeAsync(` までに `TEST` の文字列がないことを要求する | `boundary.test.ts` 418〜421 行 |
| R4-C3 | §5.1 手順 3、4 | 手順 3 と 4 が `recordTestTransport` を二か所に置いている。class の brand を確かめる関数は class を import する必要があるので、view に置く。`transport-authority.ts` には検査なしの記録関数（view だけが呼ぶ）を置く。view は `instanceof` で本物の class の prototype を持つ object も拒否する | 循環の回避（`async-process-transport.ts` が `transport-authority.ts` を import する） |
| R4-C4 | §5.1 手順 5、r2 の M8 | `measured-evidence.ts` 89 行の `instanceof AsyncRealLimaTransport` は、`Object.create` の object で getter が `TypeError` を投げる（E7）。brand の検査に変えることを推奨する（任意。HDR-30 の範囲で決める）。M8 は「brand の検査を外す」に改める | E7 |
| R4-C5 | §5.1 の試験の置き換え | 静的な検査だけに置き換える案（V-S）に加え、権限を持たない純粋な判断の関数で振る舞いを試す案（V-P）を出す（§7） | §7 |
| R4-C6 | §5.2 手順 3 | provenance に writer の参照を加えると、公開 API の `limaBackendProvenance` から `write`、`removeOwned`、`close` に届く。W-B′（同一性の真偽だけを返す関数）を推奨する | `index.ts` 57 行（`export * from './lima-backend.ts'`）、`runtime-validation-config-writer.ts` 48〜98 行 |
| R4-C7 | §5.2 手順 6、R-A7 | `checkVmCreationBinding` を run の module に移しても、readiness が factory を import する限り、factory が entry を import すると `factory → entry → readiness → factory` の循環になる（E5 で模擬） | §6.2 |
| R4-C8 | §1.3 | `DELEGATED` の RV transport では `realTransport` が false になる。readiness と entry の本番の分岐（readiness 289 行、entry 106 行、`verifyLimaBinary` などの basis）は、そのままでは VERIFIED にならない。RV の transport の brand を `[R]` で確かめる経路が要る（WP6-4 の仕様に加える） | `lima-backend.ts` 445 行、`runtime-validation-readiness.ts` 288〜289 行 |
| R4-C9 | §2.3 | `run-registry.ts` の新しい export は `index.ts` 111 行の `export *` で公開される。RV と bootstrap の関数を出さない形に変える | `index.ts` 111 行 |
| R4-C10 | §2.3 手順 3 | registry の root に `checkPrivateRuntimeRoot` を当てると、registry の file が `private_root_unexpected_entry` になる | §2.2、E6 |
| R4-C11 | §2.5 HDR-28 (a) | 「空の directory」は `checkPrivateRuntimeRoot` の「5 つの directory が要る」と両立しない。空であるべきなのは registry の directory | §2.2 |
| R4-C12 | §6 A11 | 包む object（委譲する wrapper）に `TEST_DOUBLE` や `DELEGATED` を付けると、許可の検査のない test の入口で本物の transport を動かせる。authority の検査は、実際に command を起こす object（transport の `run` と OS の adapter）の中で、command ごとに行う必要がある | §4 の #2 |

### 3.2 P0

| ID | 内容 | 対象 | 状態 |
|---|---|---|---|
| HDR-31（新規） | registry の置き場所と closed layout の矛盾（§2.2） | 実行、HDR-28、WP6-5R | 未決 |
| A12（r3） | 実行に要る Policy の決定（C2〜C6、C12、C13、HDR-28-P） | 実行 | 未決 |
| A13 / HDR-18（r3） | 同じ process の任意の code は防げない | 実行 | 未決 |
| HDR-22、HDR-25、HDR-02〜06（r3） | registry の authority、launcher、RV の Policy、OS の primitive、guest、外側の network、raw の保存 | 実行 | 未決 |
| WP6-1a / 1b に対する P0 | **なし** | — | — |

### 3.3 P1

| ID | 内容 | 根拠 | 緩和 | 時期 |
|---|---|---|---|---|
| N-P1-1 | `recordTransportAuthority` で任意の object に `REAL_GATED` を付けられる（3 つの試験が実際に付けている） | `transport-authority.ts` 16〜19 行、`async-orchestrator.test.ts` 166 行、`measured-evidence.test.ts` 80、113 行 | WP6-1a | 今 |
| N-P1-2 | `markProductionOrchestratorCapabilities` で任意の object を PRODUCTION にできる。orchestrator と実行の capability が同じ `ORIGIN` を使うので、その object は実行の capability としても、recovery の permit の条件としても PRODUCTION に見える。今は `REAL_EXECUTION_ENABLED` が false なので permit は出ない | `trusted-capabilities.ts` 37、60〜64 行、`async-execution-orchestrator.ts` 123、225、287 行、`run-permit.ts` 44〜45 行 | WP6-1a | 今 |
| N-P1-3 | `recordApprovedConfigWriter` で任意の object（`{}`）を APPROVED にできる。関数は `[E]` の module にある | `config-writer-authority.ts` 17〜21 行、`stage2b-config-writer.test.ts` 241〜242 行 | WP6-1b | 今 |
| N-P1-4 | r3 の WP6-4 の循環の回避が足りない（R4-C7） | E5 | lease を葉の module（`runtime-validation-lease.ts`）に置く | WP6-4 の前 |
| N-P1-5 | `DELEGATED` と readiness の `realTransport` の食い違い（R4-C8） | `lima-backend.ts` 445 行 | `limaBackendTransportIs(backend, t)` と、`[R]` の brand の検査 | WP6-4 |
| N-P1-6 | wrapper による authority の洗い替え（R4-C12） | `lima-backend.ts` 163〜166 行は構築の時だけ見る | 実行する object の中で command ごとに lease を確かめる。test の入口は `DELEGATED` を受けない | WP6-4、WP6-6 |
| N-P1-7 | `initializeClock` が本番でない reading を受ける | `run-registry.ts` 475 行 | bootstrap の module で本番の reading を要求する（§2.4.2） | HDR-28 |
| N-P1-8 | `run-registry.ts` の新しい export が公開される（R4-C9） | `index.ts` 111 行 | 名前の列挙に変える | WP6-5R、HDR-28 |
| N-P1-9 | W-B の writer の参照の公開（R4-C6） | `index.ts` 57 行 | W-B′ | WP6-1b |
| A6 / HDR-29（r3） | lock を失ったら cleanup しない。VM が残りうる | r3 §4 I4 | Human の recovery | 未決 |
| A14（r3） | package の entry から届く module の増加 | E5: WP6-5R で 45 → 51 module。増えるのは `runtime-validation-authorization` と `candidate-run-authorization`、`candidate-guest-agent`、`candidate-invocation`、`candidate-extractors`、`candidate-integrity` | R-A3 の試験で、増える集合を列挙して固定する | WP6-5R |

### 3.4 P2

| ID | 内容 | 根拠 | 緩和 |
|---|---|---|---|
| N-P2-1 | 本物の transport の class の prototype を持つ偽の object で、getter が `TypeError` を投げる。`measured-evidence.ts` 89 行（E7）、`lima-backend.ts` 467、527 行、`smoke-one-vm.ts` 144 行、`async-execution-orchestrator.ts` 196、230 行 | E7 | `instanceof` を brand の検査（`authorityOf(t) !== undefined`）に変える（任意） |
| N-P2-2 | `createNodeProcessPrimitive()` は引数なしで本物の OS の操作を使う。test の file がこれを呼び、`recordTestProcessAdapter` で登録すると、`REAL_WITH_TEST_ADAPTER` の transport で本物の process を起こせる（evidence は synthetic のまま）。試験の file への静的な規則は harness の directory にしかない | `os-process-binding.ts` 691 行、`boundary.test.ts` 584、211 行 | boundary の規則で、すべての試験の file に引数なしの呼び出しを禁じる（HDR-32、新規） |
| N-P2-3 | `#assertHeld` と追記の間に、operator が lock を壊して別の session が取ると、二つの session が追記しうる | `run-registry.ts` 376〜380 行、391 行以降の `#append` | lock は operator の手でしか壊れない（既知の限界）。手順書に記す |
| N-P2-4 | `DELEGATED` と `TEST_DOUBLE` は誰でも付けられる（権限はない） | r3 A1 | 印の意味を「受け入れるだけ」に限る規則を boundary で固定 |
| N-P2-5 | V-P の純粋な判断の関数のうち `smoke-one-vm.ts` に置くものは、`index.ts` 127 行の `export *` で公開される | `index.ts` 127 行 | 公開してよい（権限を持たない純粋な写像）。hidden の一覧には入れない |
| P2-6（既存） | `tools/prep/ci.mjs` がときどき失敗する | worklog | 未解決 |

---

## 4. 敵対的な architecture review（Task 4）

| # | 攻撃 | 重さ | Evidence | 緩和 | 残る Human Decision |
|---|---|---|---|---|---|
| 1 | 本番の authority の偽造 | P1（今）→ WP6-1a / 1b の後は P2 | N-P1-1、N-P1-2、N-P1-3。下流の拒否は定数（`lima-backend.ts` 166 行、`run-permit.ts` 38、44 行）と、measured の要件の組み合わせに頼っている | WP6-1a: class の private field の brand、`PRODUCTION_CAPABILITIES` の同一性、二つの origin の分離。WP6-1b: APPROVED の集合を factory に移す | HDR-15r3、HDR-24、HDR-30 |
| 2 | `DELEGATED` の transport の迂回 | P1（WP6-4 の設計） | `DELEGATED` は誰でも付けられる。wrapper は本物の transport に委譲できる（N-P1-6）。`realTransport` が false なので readiness の本番の分岐と食い違う（N-P1-5） | command ごとの lease の検査を、`RvLimaTransport.run` の最初の文と OS の adapter の中に置く（静的な規則で固定）。backend の構築の時の検査に頼らない。readiness は RV の brand を `[R]` で確かめる | HDR-23（R-A の追加）、HDR-03 |
| 3 | TEST_DOUBLE の昇格 | P2 | `recordTestTransport` から `REAL_GATED` に移す関数は WP6-1a の後に存在しない。残るのは N-P2-2（本物の primitive を test の adapter として登録する経路。evidence は synthetic で、本番の authority にはならない） | WP6-1a の T3、T16、T18。N-P2-2 は HDR-32 | HDR-32 |
| 4 | 任意の呼び出し元 | P2 | `executeOneVmSmokeAsyncCore` は module から export されている（`index.ts` からは出ない）。WP6-1a の後、PRODUCTION は `PRODUCTION_CAPABILITIES` の同一性だけで決まる。`openRuntimeValidationConfigWriter` は誰でも呼べるが、本物の root の検査を通る root しか受けない。bootstrap の関数は誰でも呼べるが、空の directory に一度だけ（§2.4.4） | 公開 API から出さない（R4-C9）。importer の allowlist | HDR-28-P |
| 5 | registry の初期化の悪用 | P1 | 本番でない reading（N-P1-7）。途中の状態の再利用 | 本番の reading の要求、修復しない方針、Human の表示の確認、anchor の照合 | HDR-28、HDR-31 |
| 6 | module の import の循環 | P2（WP6-1a / 1b）、P1（WP6-4） | E5: WP6-1a と WP6-1b は新しい循環を作らない。WP6-4 は r3 の回避では循環が残る | lease の葉の module | HDR-23 |
| 7 | 実行時の identity の差し替え | P2 | r3 §3（読み込んだ code と disk の TOCTOU、exec と hash の間の binary の差し替え）。試験の file は `execPath` という文字列を使えない（`boundary.test.ts` 211 行）ので、launcher の試験は文字列の検査に頼れない | r3 §3 のまま。launcher の試験は注入した値で行う | HDR-18、HDR-25、HDR-26 |
| 8 | registry の lock の喪失 | P1（実行）、P2（bootstrap） | `#assertHeld` は追記の前に token を読む（`run-registry.ts` 376〜380 行）。N-P2-3 | 実行: r3 I4（止めて、cleanup しない）。bootstrap: 捨てる | HDR-29 |
| 9 | recovery の authority の悪用 | P1（今）→ P2 | recovery の permit は `capabilityOrigin(capabilities) === 'PRODUCTION'` を見る。今は orchestrator の印でもこれを満たす（N-P1-2） | WP6-1a の origin の分離。CLEANUP_ONLY の範囲は r3 §4 のまま | HDR-16 |
| 10 | B2 の gate の迂回 | P2 | WP6-1a は B2 の定数、鍵、`PrivateRunRegistry.open`、gate の判断を変えない。変えるのは authority の読み方だけで、`boundary.test.ts` 392 行（smoke の measured の分岐）、`stage2b-async-binding.test.ts` 203 行（`realTransport: authority === 'REAL_GATED'`）、`run-permit.ts` の正規表現（545 行）の文字列は保つ | WP6-1a の受け入れ基準に、これらの文字列と B2 の試験の不変を入れる（§9.1） | WP6-1a が B2 の module を編集することの承認（G1a-3） |

---

## 5. 図（更新）

### 5.1 authority の連鎖（実行は無効のまま）

```mermaid
flowchart TD
  H["Human（macOS Terminal）"] -->|"layout の 5 directory と空の registry を作る"| ROOT[("private data root")]
  H -->|"起動（HDR-28、HDR-28-L）"| BL["[I] bootstrap launcher"]
  BL --> BM["[R] registry-bootstrap<br/>本番の reading を要求"]
  BM --> HCS["[I] host-clock-source"]
  BM --> RRB["[E] run-registry<br/>bootstrapRuntimeValidationRegistry<br/>（index から出さない）"]
  RRB -->|"CLOCK_INITIALIZED + clock-head"| REG[("registry")]
  RRB -->|"anchor を表示"| H
  H -->|"repository の外で署名<br/>registryAnchor・privateDataRoot・nonce"| ENV["署名した envelope"]
  ENV --> VE["[R] envelope の検証（消費しない）<br/>TRUSTED_OPERATION_KEYS は空"]
  VE --> OPEN["[E] openForRuntimeValidation<br/>anchor の照合"]
  OPEN --> GRANT["authorizeRuntimeValidationCore<br/>nonce の消費"]
  GRANT --> GO["readiness GO<br/>（HDR-31 のため今は到達できない）"]
  GO --> ADM["admission"] --> LEASE["run lease（葉の module）"]
  LEASE --> EXEC["RvLimaTransport.run<br/>command ごとに lease を確認"]
  EXEC --> OSA["[R] OS adapter（HDR-03 まで作らない）"]
  classDef off fill:#3b1d4a,stroke:#ff8c1a,color:#fff;
  class VE,GO,EXEC,OSA off;
```

### 5.2 capability の origin（WP6-1a の後）

```mermaid
flowchart LR
  subgraph TC["trusted-capabilities.ts"]
    EO["EXECUTION_ORIGIN（WeakMap）<br/>issueTestExecutionCapabilities だけが TEST を書く<br/>PRODUCTION を書く関数はない"]
    TO["TEST_ORCHESTRATORS（WeakSet）<br/>markTestOrchestratorCapabilities"]
  end
  subgraph AO["async-execution-orchestrator.ts"]
    OO["orchestratorOrigin(caps)<br/>caps === PRODUCTION_CAPABILITIES → PRODUCTION<br/>TEST_ORCHESTRATORS → TEST"]
    PC["PRODUCTION_CAPABILITIES<br/>Object.freeze、export しない"]
  end
  RP["run-permit.ts<br/>capabilityOrigin(exec) === 'PRODUCTION'"]
  OO --> PC
  OO --> TO
  RP --> EO
```

### 5.3 module の層（WP6-1a、WP6-1b の後。`[E]` から `[R]`、`[I]` への辺はない）

```mermaid
flowchart TB
  subgraph E["[E] package の entry から届く"]
    IDX["index.ts"] --> LB["lima-backend.ts"]
    LB --> TAV["transport-authority-view.ts（新）"]
    TAV --> TA["transport-authority.ts"]
    TAV --> APT["async-process-transport.ts（#authority）"]
    TAV --> PT["process-transport.ts（#authority）"]
    LB --> CWA["config-writer-authority.ts<br/>TEST_DOUBLE / FACTORY"]
    ME["measured-evidence.ts"] --> TAV
    SM["smoke-one-vm.ts"] --> TAV
    AEO["async-execution-orchestrator.ts"] --> TAV
    AEO --> TCAP["trusted-capabilities.ts"]
  end
  subgraph R["[R] 届かない（RV）"]
    RD["runtime-validation-readiness.ts"] --> F["runtime-validation-config-writer.ts<br/>APPROVED_RUNTIME_VALIDATION_WRITERS"]
    EN["runtime-validation-entry.ts"] --> F
    EN --> RD
    EN <--> AC["runtime-validation-acceptance.ts（既存の循環）"]
  end
  subgraph I["[I] 隔離"]
    VCW["vm-config-writer.ts"]
    HCS2["host-clock-source.ts"]
  end
  F --> VCW
  F --> CWA
  F --> LB
  RD --> HCS2
  RD --> LB
  EN --> LB
```

---

## 6. WP6-1b の仕様の検証（Task 3）

### 6.1 module graph との照合（E4）

| 確かめること | 結果 | 根拠 |
|---|---|---|
| APPROVED の writer の印を factory が持つか | **今は持たない。** APPROVED の集合と記録関数は `config-writer-authority.ts`（`[E]`）にある。factory は記録関数を呼ぶだけ | `config-writer-authority.ts` 7、17〜21 行、`runtime-validation-config-writer.ts` 132〜136 行 |
| package の entry から届く module が APPROVED を発行できるか | **今はできる。** `recordApprovedConfigWriter` は export されていて、`lima-backend.ts` 経由で届く module にある。試験は `{}` に付けている | `stage2b-config-writer.test.ts` 241〜242 行 |
| W-B の後、届く module が APPROVED を発行できるか | **できない。** APPROVED の集合は factory（`[R]`）の module の中の WeakSet になる。`[E]` に残るのは、backend が受け入れるかどうかの `FACTORY` の印だけ | §6.3 |
| factory は `[R]` か | はい。importer は `src/testing/config-writer-for-tests.ts` だけ。package の entry から届かない | E4、`boundary.test.ts` 874 行 |
| TEST の writer の印は別のままか | はい。`TEST_CONFIG_WRITERS` は `config-writer-authority.ts` に残り、`recordTestConfigWriter` は `src/testing/` だけが呼ぶ。`FACTORY` とは排他 | `stage2b-identity-binding.test.ts` 287 行 |
| 新しい循環 | WP6-1b の辺（readiness → factory、entry → factory）を足しても、循環は既存の一つだけ。届く module の数は 45 のまま | E5 |
| 後の WP の循環 | factory が entry を import すると循環になる。r3 の回避（`checkVmCreationBinding` を移す）では残る | E5、R4-C7 |

### 6.2 import の模擬（E5）

| 段階 | 循環（強連結成分） | 届く module の数 | 禁じた module に届くか |
|---|---|---|---|
| 今 | entry ↔ acceptance | 44 | いいえ |
| WP6-1a の後（view を追加） | 同じ | 45 | いいえ |
| WP6-1a と WP6-1b の後 | 同じ | 45 | いいえ |
| WP6-5R の後（registry、ledger store → authorization） | 同じ | 51 | いいえ |
| WP6-4: factory → entry（r3 の回避を含む） | acceptance、factory、entry、readiness | 45 | いいえ |
| WP6-4: lease の葉の module を factory と entry が import | entry ↔ acceptance だけ | 45 | いいえ |

「禁じた module」は `os-process-binding`、`os-clock-timer`、`vm-config-writer`、`host-clock-source`、`runtime-validation-config-writer`、`runtime-validation-entry`、`runtime-validation-readiness`、`candidate-handoff`。testing には、どの段階でも届かない。

### 6.3 W-B′ の仕様（推奨。W-B との違いは手順 3〜5）

| 順 | file | 変更 |
|---|---|---|
| 1 | `src/config-writer-authority.ts` | `APPROVED_CONFIG_WRITERS` と `recordApprovedConfigWriter` を消す。`ConfigWriterAuthority = 'TEST_DOUBLE' \| 'FACTORY'`。`FACTORY_CONFIG_WRITERS = new WeakSet<object>()`。`recordFactoryConfigWriter(w)` は TEST に記録済みなら `config_writer_is_test_double` を投げる。`recordTestConfigWriter(w)` は FACTORY に記録済みなら `config_writer_is_factory` を投げる。`configWriterAuthorityOf` は `'FACTORY'`、`'TEST_DOUBLE'`、`undefined` を返す |
| 2 | `src/runtime-validation-config-writer.ts` | module の中に `APPROVED_RUNTIME_VALIDATION_WRITERS = new WeakSet<object>()`（export しない）。`openRuntimeValidationConfigWriter` は `const r = open(input, checkPrivateRuntimeRoot, undefined);` の行をそのまま保ち、続けて `if (r.ok) { recordFactoryConfigWriter(r.writer); APPROVED_RUNTIME_VALIDATION_WRITERS.add(r.writer); }`。読み取りだけの `isApprovedRuntimeValidationConfigWriter(w: unknown): boolean` を export する。`openRuntimeValidationConfigWriterCore` は何も記録しない（今と同じ） |
| 3 | `src/lima-backend.ts` | provenance は変えない（writer の参照を出さない）。`LimaBackendLogic` に `usesConfigWriter(w: unknown): boolean { return w === this.#o.configWriter; }`。`export function limaBackendUsesConfigWriter(backend: unknown, writer: unknown): boolean`（`viewOf` を使う。真偽だけを返す）。`instanceConfigBindingRules` の `writerAuthority === undefined` の規則は変えない |
| 4 | `src/runtime-validation-readiness.ts` | `PreflightContext` に省略可能な `configWriter?: unknown` を加える。`verifyNetworkIsolationConfig(backend, configWriter?: unknown)`。289 行を `if (!isApprovedRuntimeValidationConfigWriter(configWriter) \|\| !limaBackendUsesConfigWriter(backend, configWriter)) return notVerified('network_isolation_configured', 'no approved VM config writer');` に置き換える。basis の文字列と、`realTransport` の検査の後という順序は保つ。`collectPreflightEvidence` は `ctx.configWriter` を渡す |
| 5 | `src/runtime-validation-entry.ts` | `checkVmCreationBinding(admission, backend, configWriter?: unknown)`。105 行を `if (isProductionAdmission(admission) && !(isApprovedRuntimeValidationConfigWriter(configWriter) && limaBackendUsesConfigWriter(backend, configWriter))) rules.push('config_writer_not_approved');` に置き換える。rule の文字列は保つ。`admitRuntimeValidation` の本文には触れない（pin した試験 169〜174 行） |
| 6 | `src/testing/config-writer-for-tests.ts`、`transports-for-tests.ts` | 変更なし（`recordTestConfigWriter` のまま） |

**W-B（r3）との比較:**

| | W-B（provenance に writer の参照） | W-B′（同一性の真偽） |
|---|---|---|
| 公開 API から writer に届くか | 届く（`limaBackendProvenance` は `index.ts` 57 行で公開。writer の `write`、`removeOwned`、`close` を呼べる） | 届かない |
| pin した試験 | 影響なし（`ctxFor` は `backend: undefined`） | 影響なし（`configWriter` は省略可能。省略すると今と同じ NOT_VERIFIED） |
| 呼び出し側の負担 | なし | readiness と entry に writer を渡す必要がある（WP6-4 の run の module が渡す） |
| 推奨 | — | **W-B′** |

### 6.4 4 つの security の試験の変更（実装しない）

| file と行 | 今の保証 | 置き換え | 同等か、より強いか |
|---|---|---|---|
| `test/stage2b-config-writer.test.ts` 9、239〜243 | test の writer は APPROVED にできない。APPROVED にした `{}` は TEST にできない | import を `configWriterAuthorityOf, recordFactoryConfigWriter, recordTestConfigWriter` と factory の `isApprovedRuntimeValidationConfigWriter` に変える。(a) `recordFactoryConfigWriter(testWriter)` は `config_writer_is_test_double`。(b) `{}`、`{ ...testWriter }`、`new Proxy(testWriter, {})`、`Object.create(RuntimeValidationConfigWriter.prototype)`、`core` の writer のどれも `isApprovedRuntimeValidationConfigWriter` が false。(c) `{}` に `recordFactoryConfigWriter` を付けても `isApprovedRuntimeValidationConfigWriter` は false で、`recordTestConfigWriter` は `config_writer_is_factory` | **より強い。** 今は任意の object が APPROVED になれることを試験自身が示している。置き換えの後は、FACTORY の印を付けても APPROVED にならないことを示す |
| `test/stage2b-identity-binding.test.ts` 285〜286 | APPROVED の `.add(` は `config-writer-authority.ts` だけ。記録関数は factory だけが呼ぶ | `APPROVED_RUNTIME_VALIDATION_WRITERS.add(` は `runtime-validation-config-writer.ts` に一か所だけ。`recordFactoryConfigWriter(` は `config-writer-authority.ts` と factory だけ。`recordTestConfigWriter(` の行（287）は今のまま | 同等（発行の場所が `[R]` に移る分、より強い） |
| `test/stage2b-async-binding.test.ts` 183、200 | entry と readiness の本番の分岐の文字列と、readiness での順序（実 transport の検査の後） | 183: §6.3 手順 5 の行の文字列。200: §6.3 手順 4 の行の文字列。`approved > real` の順序の検査は保つ。161 行（TEST の writer は TEST_DOUBLE）と 203 行は変えない | 同等 |
| `test/boundary.test.ts` 863〜876 | 記録関数は factory だけが呼ぶ。`.add(` は authority の file だけ。src のどこも factory を import しない。factory は届かない | (a) `APPROVED_RUNTIME_VALIDATION_WRITERS.add(` は factory に一つだけで、`openRuntimeValidationConfigWriter` の本文の、`const r = open(input, checkPrivateRuntimeRoot, undefined);` の後にある。(b) `recordFactoryConfigWriter(` は `config-writer-authority.ts` と factory だけ。(c) factory を import してよいのは readiness と entry だけ（WP6-4 から run と lease の利用側）。(d) `isApprovedRuntimeValidationConfigWriter` を使う src は readiness と entry だけ。(e) factory は package の entry の graph にない（今と同じ）。(f) `config-writer-authority.ts` に `APPROVED` という文字列がない。866 行の `PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED = false` と、`trusted-capabilities.ts` が writer を参照しない検査は保つ | **より強い。** 「src のどこも factory を import しない」は importer の allowlist に変わるが、届かないことの検査と発行の一か所の検査が加わる |

---

## 7. WP6-1a の file ごとの仕様（Task 2）

### 7.1 変える file と手順

| 順 | file | 変更 | 保つ文字列（試験が見るもの） |
|---|---|---|---|
| 1 | `src/async-process-transport.ts` | `readonly #authority: 'REAL_GATED' \| 'REAL_WITH_TEST_ADAPTER'` を加え、private constructor の 4 つ目の引数で決める。`fromExecutionDecision` は `'REAL_GATED'`、`withTestAdapter` は `'REAL_WITH_TEST_ADAPTER'` を渡す。`static authorityOf(t: unknown)` は `typeof t === 'object' && t !== null && #authority in t ? t.#authority : undefined`。`#executionPermitted` は `this.#authority` を読む。import から `recordTransportAuthority`、`transportAuthorityOf` を外す | 95 行の guard の行（`real_transport_not_authorized`）、`process_adapter_not_registered_for_tests` |
| 2 | `src/process-transport.ts` | `readonly #authority: 'REAL_WITH_TEST_ADAPTER'`、`static authorityOf`。`#executionPermitted` は `this.#authority === 'REAL_WITH_TEST_ADAPTER' && isTestProcessAdapter(this.#adapter)`。`'REAL_GATED'` の文字列と使わなくなった `#decision`、import を消す | `throw new Error('real_transport_not_authorized:sync_transport_retired');`（`boundary.test.ts` 413 行） |
| 3 | `src/transport-authority.ts` | `recordTransportAuthority` を消す。`TRANSPORTS` は `TEST_TRANSPORTS = new WeakMap<object, 'TEST_DOUBLE'>()` にする（WeakMap のまま。`new WeakSet<object>()` は 3 つのまま）。検査なしの `recordTestTransportEntry(t)`（二度目は `transport_authority_already_recorded`）と `testTransportAuthorityOf(t)` を export する。`TransportAuthority` の型は今のまま（`DELEGATED` は WP6-4） | `boundary.test.ts` 407 行の数 |
| 4 | `src/transport-authority-view.ts`（新規） | import は `transport-authority.ts`、`async-process-transport.ts`、`process-transport.ts` の 3 つだけ。`transportAuthorityOf(t) = AsyncRealLimaTransport.authorityOf(t) ?? RealLimaTransport.authorityOf(t) ?? testTransportAuthorityOf(t)`（本物の class を先に読む）。`recordTestTransport(t)` は、どちらかの `authorityOf` が値を返すか、`t instanceof AsyncRealLimaTransport \|\| t instanceof RealLimaTransport` なら `transport_is_real_class` を投げ、そうでなければ `recordTestTransportEntry(t)`。V-P を採るなら、純粋な `backendTransportRule(authority)`（`undefined` → `transport_not_authorized`、`REAL_GATED` で B2 の定数が false → `real_transport_not_authorized`、ほか → `undefined`）をここに置く。index からは export しない | — |
| 5 | `lima-backend.ts`、`measured-evidence.ts`、`smoke-one-vm.ts`、`execution-orchestrator.ts`、`async-execution-orchestrator.ts` | `transportAuthorityOf` の import 先を view に変える。`lima-backend.ts` の `checkTransportAuthority` は V-P なら `backendTransportRule` に委ねる | `realTransport: authority === 'REAL_GATED'`（async-binding 203 行）、smoke の `if (authority === 'REAL_GATED') return isEligibleMeasuredAssessment(measured) ? 'measured' : 'unverified';`（boundary 392 行）、measured-evidence 90 行の式 |
| 5b（任意） | `measured-evidence.ts` 89 行 | `AsyncRealLimaTransport.authorityOf(f.transport) !== undefined ? (f.transport as AsyncRealLimaTransport) : undefined`（N-P2-1） | 90 行の式 |
| 5c（任意） | `lima-backend.ts` 467、527 行、`smoke-one-vm.ts` 144 行、`async-execution-orchestrator.ts` 196、230 行 | 同じ brand の検査 | — |
| 6 | `src/testing/transports-for-tests.ts`、`async-transports-for-tests.ts` | `registerTestTransport`、`registerAsyncTestTransport` は view の `recordTestTransport` を使う。`recordTransportAuthority` の import を外す | — |
| 7 | `src/trusted-capabilities.ts` | `markProductionOrchestratorCapabilities` を消す。`ORIGIN` を `EXECUTION_ORIGIN` に改名し、書くのは `issueTestExecutionCapabilities` だけ（`'TEST'`）。`TEST_ORCHESTRATORS = new WeakSet<object>()`、`markTestOrchestratorCapabilities` はここに加える。`isTestOrchestratorCapabilities(v)` を export する。`capabilityOrigin` は `EXECUTION_ORIGIN` だけを読む | `productionExecutionCapabilities` が `issueTestExecutionCapabilities` より前（boundary 427〜428 行の slice）、`ok: true` がないこと |
| 8 | `src/async-execution-orchestrator.ts` | `function orchestratorOrigin(caps: unknown): CapabilityOrigin \| undefined`（`caps === PRODUCTION_CAPABILITIES` なら `'PRODUCTION'`、`isTestOrchestratorCapabilities(caps)` なら `'TEST'`）を、`const PRODUCTION_CAPABILITIES` より前に置く（R4-C2）。123 行は `orchestratorOrigin(caps)`。`PRODUCTION_CAPABILITIES` は `Object.freeze({ … })`（同じ 9 つの field、export しない）。225 行、287 行は変えない | wiring の 8 つの token（boundary 419 行）、`permit = issueProductionRunPermit(…)` の正規表現（boundary 551 行） |
| 9 | `src/run-permit.ts` | 変更なし（R4-C1） | 545 行の正規表現 |

### 7.2 試験の置き換えと追加（Task 2 の要件）

**HDR-30 の二つの案:**

| | V-S（r3） | V-P（推奨） |
|---|---|---|
| 「偽の `REAL_GATED` でも下流が拒否する」の扱い | source の文字列の静的な検査に置き換える | 権限を持たない純粋な判断の関数（`backendTransportRule('REAL_GATED')`、`smokeEvidenceClassFor('REAL_GATED', measured)`）を、文字列の値で振る舞いとして試す。静的な検査は「object を受ける関数がその判断の関数に委ねる」ことの確認に使う |
| 偽造の経路 | なし | なし（関数は authority の値を受けて rule か class を返すだけで、object に印を付けない） |
| 追加の公開 API | なし | `smokeEvidenceClassFor` は `index.ts` 127 行の `export *` で公開される（N-P2-5）。`backendTransportRule` は view に置くので公開されない |

**3 つの試験の置き換え:**

| 今の試験 | 置き換え |
|---|---|
| `async-orchestrator.test.ts` 24 行の import、163〜169 行 | (a) 同じ `gatedLike`（印なし）を `transport: () => gatedLike` で渡し、`TRUSTED_ADAPTER` と `['transport_not_authorized']` で拒否、`w.primitive.specs.length === 0`、`audit(w)` が空。(b) `recordTestTransport(gatedLike)` の後も `transportAuthorityOf(gatedLike) === 'TEST_DOUBLE'`（`REAL_GATED` にならない）。(c) V-P: `backendTransportRule('REAL_GATED') === 'real_transport_not_authorized'`、`backendTransportRule(undefined) === 'transport_not_authorized'`。V-S: `lima-backend.ts` の分岐の文字列と B2 の定数が false |
| `measured-evidence.test.ts` 17 行の import、77〜83 行 | 候補 = 印なしの `gatedLike`、TEST_DOUBLE に登録した fake、`{ ...withTestAdapterInstance }`、`new Proxy(withTestAdapterInstance, {})`、`Object.create(AsyncRealLimaTransport.prototype)`（5b を採った場合。採らない場合は「例外になる」を記録する試験にする）。どれも `missing` に `approved_os_process_adapter`、`process_lifecycle_evidence`、`transport_command_results` を含む。84 行以降（forging adapter）は変えない |
| `measured-evidence.test.ts` 108〜123 行 | 同じ候補を `observeSmokeRun` に渡す。印なし、Proxy、`Object.create` は `unverified`、TEST_DOUBLE は `synthetic`。`measured` に `undefined`、偽の ELIGIBLE、そのコピーを付けても `measured` にならない。V-P: `smokeEvidenceClassFor('REAL_GATED', x)` は 3 つとも `unverified`。`isEligibleMeasuredAssessment(forgedEligible) === false` は保つ |

**新しい file `test/stage2b-authority-closure.test.ts`（file を書かない。`WRITING_TESTS` に入れない。`spawn`、`execPath` などの禁止の token を使わない）:** r2 §6.1 の T1〜T11 に、次を加える。

| ID | 入力 | 期待 |
|---|---|---|
| T15 | `recordTestTransport` に `Object.create(AsyncRealLimaTransport.prototype)`、`Object.create(RealLimaTransport.prototype)` | `transport_is_real_class` |
| T16 | `withTestAdapter` の本物の instance の Proxy と spread のコピー | `transportAuthorityOf` は `undefined`。本物の instance は `REAL_WITH_TEST_ADAPTER` のまま |
| T17 | `AsyncRealLimaTransport.fromExecutionDecision` に TEST の adapter と `{ decision: 'AUTHORIZED' }`、`productionExecutionCapabilities`、`executeOneVmSmokeAsync` | `real_transport_not_authorized`、5 つの rule、AUTHORIZATION で REFUSED（今の値と同じ） |
| T18 | `import * as` で 4 つの module（`transport-authority`、view、`trusted-capabilities`、`config-writer-authority`）の export を列挙 | `TEST_DOUBLE` を `REAL_GATED`、`REAL_WITH_TEST_ADAPTER`、PRODUCTION、APPROVED に変える関数がない |
| T19 | orchestrator の TEST の capability を `issueProductionRecoveryPermit` に渡す | `undefined`（`capabilityOrigin` が `undefined`。R4-C1） |

### 7.3 置き換えの試験の表（要件 × 試験）

| 要件 | 試験 |
|---|---|
| 任意の object を `REAL_GATED` にできない | T1、T2、T18、R1(b)、mutation M1、M3 |
| コピーと Proxy は本番の authority を得ない | T2、T16、R2、R3、M3 |
| TEST_DOUBLE は本番の transport にならない | T3、T4、T15、T18、R1(b)、R3（`synthetic` のまま）、M2、M7 |
| 本番の実行はできないまま | T5、T17、T12（pin）、M4 |
| orchestrator の PRODUCTION は一か所だけ | T8〜T11、T19、M5、M6 |
| 下流の拒否が弱まらない | R1(a)(c)、R2、R3、async-binding 203 行、boundary 392 行、measured-evidence の 13 の要件（`measured-evidence.test.ts` 60〜64 行）、M8（brand の検査を外すと失敗する、に改める） |
| B2 の振る舞いが変わらない | T12、T13、T14、`async-orchestrator.test.ts` の残りの全部、`execution-orchestrator.test.ts`、`smoke-one-vm.test.ts` |

### 7.4 boundary の規則の更新（WP6-1a）

| 行 | 今 | 更新 |
|---|---|---|
| 340〜341 | `recordTransportAuthority(`、`recordTestProcessAdapter(` を呼べる file | `recordTransportAuthority` はどの src にもない。`recordTestTransportEntry(` は `transport-authority.ts` と view だけ。`recordTestTransport(` は view と `src/testing/` だけ。`recordTestProcessAdapter(` は今のまま。`#authority =` の代入は 2 つの transport の file の constructor だけ |
| 348 | hidden の一覧 | `recordTestTransport`、`recordTestTransportEntry`、`testTransportAuthorityOf`、`backendTransportRule` を加える |
| 351 | index の specifier に `transport-authority` がない | 今のまま（view の名前も含むので、view も出ないことを確かめる） |
| 407 | `new WeakSet<object>()` が 3 つ | 今のまま |
| 413〜414 | `recordTransportAuthority(t, 'REAL_GATED')` がない | `process-transport.ts` に `'REAL_GATED'` という文字列がない（より強い） |
| 433〜444 | `markProductionOrchestratorCapabilities` の呼び出し元 | 項目を消す。加える: `markProductionOrchestratorCapabilities` はどの src にもない。`export const PRODUCTION_CAPABILITIES` がない。`orchestratorOrigin` の `'PRODUCTION'` は `caps === PRODUCTION_CAPABILITIES` の一か所だけ。`EXECUTION_ORIGIN.set(` は `issueTestExecutionCapabilities` の中の一か所だけで、値は `'TEST'` |
| 新規 | — | view の import は 3 つの module だけ。view は package の entry の graph にあってよいが、index の specifier にない |

`public-api-closure.test.ts` 105〜107 行は変えなくても通る（消した関数は index にない）。

---

## 8. Policy との両立

| 作業 | path | allowed の項目 | Denied に触れるか | 判断 |
|---|---|---|---|---|
| WP6-1a | `packages/runner-controller/**`（src、`src/testing`、test） | `runtime_validation_gate_wiring`、`runtime_validation_unit_tests` | 定数（`runner_integration_execution_constant_change`）、鍵、gate の判断は変えない。B2 の module の編集は authority の読み方の変更だけ | **両立する。** ただし、B2 の module の編集が「B2 の共有の gate を変えない」の範囲であることを Human が確かめる（G1a-3）。boundary の変更は別の review |
| WP6-1b | 同上 | 同上、WP2 の factory（HD-0001） | `production_vm_config_write` は実行の例外で、code の変更ではない | **両立する。** 4 つの試験の変更は別の review |
| HDR-28 A | §2.5 | `private_data_root_configuration` ほか | 実行は HD-0001 の外 | **解釈が要る（HDR-28-P）。** 実行には新しい Human Decision |
| HDR-28 B | — | — | `trusted_human_key_enablement` の鍵の scope、`runtime_validation_authorization_reuse` | **Policy の改訂が要る** |
| HDR-31 (i) | readiness、pin した試験 | — | pin の更新（L3） | Human の決定 |
| HDR-31 (ii) | `private-runtime-root.ts` | — | H-04 の変更 | Human の決定 |
| boundary の規則 R-B1〜R-B4（bootstrap） | `test/boundary.test.ts` | — | — | 別の review。R-B1: bootstrap の launcher の importer はない。R-B2: launcher と bootstrap の module の import の allowlist（§2.4.1）。R-B3: `bootstrapRuntimeValidationRegistry` を呼ぶのは bootstrap の module だけ。R-B4: その関数の本文に `beginRun`、`consumedNonces`、`openPrivateLedgerStore`、`TAIL_REPAIRED` がない |

---

## 9. GO の条件

### 9.1 WP6-1a の GO の条件（すべて満たすこと）

| ID | 条件 |
|---|---|
| G1a-1 | Human が HDR-15r3 と、この文書の R4-C1〜C5 を承認する |
| G1a-2 | Human が HDR-30 で V-S か V-P を選ぶ。任意の 5b、5c を含めるかを決める |
| G1a-3 | Human が、WP6-1a が B2 の module（`lima-backend`、`measured-evidence`、`smoke-one-vm`、`execution-orchestrator`、`async-execution-orchestrator`、`trusted-capabilities`、2 つの transport）を編集することを、「B2 の共有の gate を変えない」の範囲として認める |
| G1a-4 | `test/boundary.test.ts` の更新（§7.4）と新しい試験の file を、Verifier / 契約の変更として別に review する |
| G1a-5 | 実装の前に、基準の `npm run typecheck`、`npm test`、`node tools/prep/check.mjs` の結果を記録する（この package では NOT_RUN） |
| G1a-6 | 受け入れ: Policy の SHA-256 と pin の 2 つの hash が変わらない。§10 の定数の一覧が変わらない。typecheck 0、`npm test` 全部 pass、`check.mjs` pass。T1〜T19 と R1〜R3 が pass。M1〜M8（M8 は改めた形）がすべて検出される。差分は §7.1 の file と試験の file だけ |
| G1a-7 | 一度に一つの WP。WP6-1a を閉じて Human の review を受けるまで、WP6-1b を始めない |

### 9.2 WP6-1b の GO の条件（すべて満たすこと）

| ID | 条件 |
|---|---|
| G1b-1 | WP6-1a が閉じて review を受けている（同じ `lima-backend.ts` を編集するので順序を固定する） |
| G1b-2 | Human が HDR-23 のうち、factory の importer の allowlist（readiness と entry）を承認する |
| G1b-3 | Human が HDR-24 で W-B か W-B′ を選ぶ（推奨は W-B′）。時期を決める |
| G1b-4 | §6.4 の 4 つの試験の file の変更を、Verifier / 契約の変更として別に review する |
| G1b-5 | 受け入れ: G1a-6 と同じ不変の条件。§6.4 の置き換えが pass。新しい循環がない（E5 と同じ計算を試験として boundary に入れるか、実装の WP で再計算して記録する）。factory は package の entry の graph にない。src に RV の run の module はまだない |
| G1b-6 | `PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED` は false のまま。factory を呼ぶ src の module を増やさない（readiness と entry の import は判定の関数のためだけ） |

### 9.3 HDR-28 と HDR-31 の前に要るもの（WP6-5R と bootstrap。今は GO ではない）

HDR-31、HDR-28-P、HDR-28-L、HDR-22、R4-C9 の承認、bootstrap の実行の Human Decision。

---

## 10. 実行の NO-GO の確認

| 事実 | 場所 |
|---|---|
| HD-0001 は `Execution-Authorized: NO` | `docs/design/core/stage2/decisions/HD-0001.md` |
| `TRUSTED_OPERATION_KEYS` と `TRUSTED_HUMAN_AUTHORIZATION_KEYS` は空 | `runtime-validation-authorization.ts` 34 行、`human-authorization.ts` 31 行 |
| `authorizeRuntimeValidation` は必ず `operation_not_enabled` を加えて拒否する | `runtime-validation-authorization.ts` 212〜218 行 |
| `REAL_EXECUTION_ENABLED`、`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED`、`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`、`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED`、`CANDIDATE_OPERATIONS_ENABLED`、`EVIDENCE_WRITER_AVAILABLE`、`AGENT_EXECUTION_ENABLED` は false | `execution-gate.ts` 21、`lima-backend.ts` 51、`private-ledger-store.ts` 28、`vm-config-writer.ts` 63、`candidate-run-authorization.ts` 20、`runtime-validation-readiness.ts` 38、`guest-agent/main.ts` 26 行 |
| `productionExecutionCapabilities` は `ok: true` を返さない | `trusted-capabilities.ts` 44〜49 行 |
| Phase A の GO は UNREACHABLE。理由は r2 §5 に加え、HDR-31 | §2.2 |
| 実行に対する P0 が残る | §3.2 |

この作業では VM、Lima、network、guest、workload を実行していない。authority を発行せず、実行を有効にせず、鍵も署名も扱っていない。push、merge はしていない。

---

## 11. 未決の Human Decision の一覧（この文書で加えたもの、変えたもの）

| ID | 内容 | 重さ | 前提にするもの |
|---|---|---|---|
| HDR-28 | 初期化の方式。推奨 A | P1 | WP6-5R、bootstrap |
| HDR-28-P（新規） | A の 3 つの例外の文言の解釈（§2.5） | P1 | HDR-28 |
| HDR-28-L（新規） | 初期化の launcher を別にするか（推奨: 別） | P2 | HDR-28 |
| HDR-31（新規） | registry の置き場所（推奨 (i)。pin の更新が要る） | P0（実行） | readiness の GO、HDR-28 |
| HDR-32（新規） | 試験の file での引数なしの `createNodeProcessPrimitive()` を禁じる規則 | P2 | — |
| HDR-30（更新） | V-S か V-P か。任意の 5b、5c | P1 | WP6-1a |
| HDR-24（更新） | W-B か W-B′ か | P1 | WP6-1b |
| HDR-23（更新） | R-A7 を「lease は葉の module」に改める。R4-C8 の readiness の RV の brand の経路 | P0（WP6-4） | WP6-4 |
| bootstrap の実行の Human Decision（新規） | HD-0001 の外で、初期化だけを Human が実行する許可 | P1 | 実行の前 |

HDR-15r3、HDR-18、HDR-22、HDR-25〜27、HDR-29、HDR-01〜14、16、17、19、21、HG-WP0〜WP7 は r3 §8 のまま未決。

---

## 12. 調べた file と、変えた file

**調べた file（読み取りだけ）:**
- `prep-policy.json`、`docs/design/core/stage2/decisions/HD-0001.md`、`stage2b-wp6-0-r3-architecture.md`、`stage2b-wp6-0-r2-validation-and-wp6-1-spec.md`（§6）。
- `src/`: `transport-authority.ts`、`async-process-transport.ts`、`process-transport.ts`（150〜210 行）、`trusted-capabilities.ts`、`config-writer-authority.ts`、`runtime-validation-config-writer.ts`、`lima-backend.ts`（1〜300、420〜574 行）、`measured-evidence.ts`（78〜126 行）、`smoke-one-vm.ts`（110〜135 行）、`run-permit.ts`、`async-execution-orchestrator.ts`（100〜130、270〜324 行）、`run-registry.ts`（1〜170、305〜505 行）、`host-clock.ts`、`host-clock-source.ts`、`private-runtime-root.ts`、`lima-host-checks.ts`（122〜142 行）、`runtime-validation-authorization.ts`（検索と 210〜219 行）、`runtime-validation-readiness.ts`（196〜205、244〜255、280〜339 行）、`runtime-validation-entry.ts`（95〜117 行）、`os-process-binding.ts`（1〜40 行と export の一覧）、`src/testing/` の 3 file、`index.ts`（検索）。
- `test/`: `boundary.test.ts`（150〜560、852〜876 行）、`async-orchestrator.test.ts`（1〜30、130〜180 行）、`measured-evidence.test.ts`（1〜25、60〜125 行）、`stage2b-config-writer.test.ts`、`stage2b-identity-binding.test.ts`、`stage2b-async-binding.test.ts`、`stage2b-entry-admission.test.ts`（108〜140 行）、`public-api-closure.test.ts`（95〜115 行）の該当箇所。
- `tools/prep/check.test.mjs`（1728〜1760 行）、root の `package.json` の scripts。

**変えた file:**
- この文書（新規）。
- `docs/worklog/current.md`（gitignore の対象）。
