# Stage 2B WP6-1d HDR-36 constructor の閉じ込め（設計だけ・未実装・未実行）

| 項目 | 値 |
|---|---|
| 基準の commit | `9ea44f151043256b00f434a153f8c94583994396` |
| Human Decision | HD-0001（`Execution-Authorized: NO`） |
| Policy の SHA-256 | `24366323…bff701755`（照合して一致。変更しない） |
| pin した試験 | `7183ddaf…a6a1c3`、`0bb18d1a…97a7a88`（照合して一致。変更しない） |
| 方法 | source を読むこと、文字列の検索、副作用のない probe 1 件（§1 E2） |
| 変更 | この文書を追加しただけ。code、試験、Policy、pin、B2 の gate、Studio、Candy、B1 の evidence は変えていない |

---

## 0. 結論

| 対象 | 判断 |
|---|---|
| 4 つの class の constructor | 4 つとも実行時に `new` で呼べることを、副作用のない probe で確かめた（E2）。書き込みの能力は source から推定したもので、**実際には確かめていない**（file を書いていない） |
| 設計 | WP6-1c と同じ形の、module の中の構築の token で閉じられる。`open` の検査、lock の token、fd の扱いは変えない（§2） |
| `instanceof` の 7 か所 | token の後は、7 か所とも「`open` で作った instance か、private field に触れると失敗する look-alike」しか通らなくなる。そのため、すぐに変える必要はない。evidence の真正さを判断する 2 か所（readiness の `nonce_registry`、measured-evidence の `durable_private_ledger`）は、本番の root の由来の印が後で要る（WP6-5R。§3） |
| 実装の gate（Task 5） | **4 つの file すべてに、まだ Human の承認がない。** 3 つは Policy の例外の path の解釈（HDR-36b）が要り、3 つは B2 と共有する（HDR-36c）。**WP6-1d の実装は NO-GO** のまま。最小の patch の計画（§6）は review のために用意した |

---

## 1. 確かめた事実

| # | 何を | command（要約） | 終了 code | 結果 |
|---|---|---|---|---|
| E1 | 基準 | `git rev-parse HEAD`、`shasum -a 256`（Policy、pin） | 0 | 一致 |
| E2 | 4 つの constructor に実行時に届くか | `node --input-type=module`。存在しない架空の path（`/nonexistent/fictional-private-root`）と合成の値で `new` だけを行い、method は呼ばない | 0 | 4 つとも作れて、`instanceof` が true。constructor は file を開かない（source で確認）。probe の後も `/nonexistent` は存在しない |

**constructor に届くことと、書き込みの能力は別の性質である。**
- E2 で証明したのは、constructor に届くことだけ。
- 書き込みの能力（§1.1 の「迂回で起きうる書き込み」）は source を読んで推定したもので、NOT_RUN。
- 書き込みを試すと private root の規則と「権限のない file system への書き込みをしない」制約に触れるので、この作業では試さない。実装の WP では、OS の一時 directory の中だけで試験する（§4）。

### 1.1 4 つの class の監査

| 観点 | `PrivateRunRegistry` | `PrivateLedgerStore` | `DurableOwnershipJournal` | `PrivateVmConfigWriter` |
|---|---|---|---|---|
| file | `src/run-registry.ts` 316 行 | `src/private-ledger-store.ts` 108 行 | `src/ownership-journal.ts` 190 行 | `src/vm-config-writer.ts` 223 行 |
| constructor の引数 | `root`、`repositoryRoot`、`token`（lock の token） | `dir`、`maxBytes`、`token`（lock の token） | `file`、`runId`、`fd`、`st`（dev / ino）、`replay`（bytes / count / last）、`fault` | `dir`、`repositoryRoot`、`identity`、`fault`、`observeBirth`、`runtimeValidationConfigs` |
| 内部の構築の場所 | `open` の 338 行だけ | `open` の 136 行だけ | `open` の 217 行だけ | `open` の 287 行だけ |
| `open` の呼び出し元（src） | `execution-orchestrator`、`async-execution-orchestrator`、`src/testing/` の 2 つ | `openPrivateLedgerStore`（`run-registry` の `beginRun` と `openRunForRecovery`、`run-session`） | `run-registry`（`openJournal`） | `runtime-validation-config-writer`（factory） |
| `open` の検査 | `checkRoot`（絶対 path、正規化、所有者、0700、`realpath` の一致、repository との重なり、**test root だけ／`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`**）。`registry.lock` を `O_EXCL` で作り、random の token を書いて fsync。registry の file の安全の検査、replay、途切れた行の修復、clock head の同期、`runs/` の確認 | `maxBytes` の範囲。`checkPrivateDirectory`（所有者、0700、symlink、repository との重なり、**test の dir だけ／`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`**）。既存の ledger の file の検査。lock の `O_EXCL` と token | journal の file の安全の検査（所有者、mode、symlink）。replay。`O_APPEND \| O_NOFOLLOW` の fd を開く。開く間の size の変化の検出 | `checkDirectory`（所有者、0700、symlink、repository との重なり、RV の `configs` の形、**test の dir だけ／`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED`**）。directory の identity。`reconcile` |
| file system と永続の状態への効果（method） | `registry.jsonl` への追記（`beginRun`、`closeRun`、`initializeClock`、`observeClock`、`recordRecovery`）、clock head の作成と削除、`runs/<id>/` の作成、空の ledger と journal の作成、`close` での lock の削除 | ledger の追記、切り詰め、`close` での lock の削除 | 渡された fd への追記と fsync、`close` での fd の close | 構成の file の公開（`O_EXCL`、hard link）、owned の記録、`removeOwned`、reconcile |
| method は authority を再検査するか | `#assertHeld` は lock の file の中身と instance の token を比べる。root の検査は二度としない | `#assertHeld` は lock の file と token を比べる。directory の検査は二度としない | `#unchanged` は path の dev / ino / size と instance の値を比べる。fd の出どころは確かめない | file ごとの identity の検査はする。directory の authority は再検査しない |
| `new` での迂回で起きうること（推定。NOT_RUN） | 呼び出し側が選んだ token で lock の file を書いておけば、`checkRoot` と lock の取得を通らずに、利用者の持つ任意の directory の registry に追記できる。`beginRun` は registry への追記と directory と file の作成の**後で** `openPrivateLedgerStore` の検査に失敗するので、書き込みは残る。`close` は token が一致すれば lock の file を消す | 同じ形で、任意の directory の ledger に追記と切り詰めができる | 呼び出し側が自分で開いた fd と、それに合う dev / ino / size を渡せば、その file に追記できる。fd の持ち主の確認がない | `checkDirectory` と reconcile を通らずに、任意の directory に構成の file を公開できる |
| Policy の例外の依存 | `production_private_ledger_write`（path に `run-registry.ts`、allowed は `private_data_root_configuration`） | 同じ（path に `private-ledger-store.ts`） | 同じ（path に `ownership-journal.ts`） | `production_vm_config_write`（path は `packages/runner-controller/**`、allowed は `human_terminal_runtime_validation_one_vm`）。code は WP2（HD-0001）で書いた |
| B2 の共有の gate | **あり。** `PrivateRunRegistry.open` は B2 の 2 つの orchestrator が使う。`execution-gate.ts` 104 行が `instanceof` で判断する | **あり。** `controller.ts` の本番の入口（51、64、75 行）と `measured-evidence.ts` 106 行が `instanceof` で判断する | **あり。** B2 の durable ownership（`run-registry`）と HS-01 の gate（`os-process-binding.ts` 515 行） | なし（B2 の capability factory は使わない。importer は RV の factory だけ） |
| pin した試験への影響 | `stage2b-entry-admission.test.ts` は `PrivateRunRegistry` を import し、`open` を使う。`new` は使わない。source の文字列の検査もない → 影響なしの見込み | なし（pin した試験は直接使わない） | なし | なし |
| ほかの静的な規則 | `boundary.test.ts` 149〜151 行（`rmSync`、`rename` などの禁止、`O_EXCL`、`O_NOFOLLOW`、`production_private_ledger_write_not_authorized` を含むこと）。`check.test.mjs` 585 行は定数の行を pin する | `check.test.mjs` 585 行（`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED` の行） | `boundary.test.ts` 536 行（削除、切り詰め、置き換えの禁止） | `boundary.test.ts` 519 行、922 行、`check.test.mjs` 586 行（定数の行） |
| test が `open` を使う file の数 | 14 | 3 | 4 | 2 |

`FORBIDDEN_TOKENS`（`boundary.test.ts` 45 行以降）に `Symbol` は入っていない。token の追加は既存の規則に触れない。

---

## 2. constructor の閉じ込めの設計（Task 2）

### 2.1 共通の形（WP6-1c と同じ）

- 各 file に `const CONSTRUCT = Symbol('<class 名>');` を置く。export しない。`Symbol.for` を使わない。object に付けない。
- constructor の最初の引数を `construct: symbol` にし、本文の最初の文で `if (construct !== CONSTRUCT) throw new Error('<name>_constructed_outside_open');` とする。
- 各 class の `open` の中の `new` だけが token を渡す（どの class も構築の場所は一つ）。
- `open` の検査、引数、例外の rule、効果の順序は一文字も変えない。
- 本番の定数（`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`、`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED` ほか）は変えない。新しい発行の経路も加えない。

**field の初期化の限界（WP6-1c と同じ）:** field の初期化子（例: `#open = true`、`#owned = new Map()`、`durable = true`、`#broken = false`）は constructor の本文より前に行われる。ただし、検査で例外になった instance への参照は外に出ない。subclass の `super` が例外を投げても、`this` は使えない。

### 2.2 class ごとの注意

| class | 構築の token の位置 | 特に注意すること |
|---|---|---|
| `PrivateRunRegistry` | `private constructor(construct: symbol, root, repositoryRoot, token)` | 4 つ目の `token` は lock の token のまま。`open` が `randomUUID()` で作り、`O_EXCL` の lock の file に書いた後で渡す。構築の token と lock の token を混ぜない（名前も変える: `construct` と `lockToken`）。`open` の中で構築が例外を投げることはない（正しい token を渡すので）。そのため、lock の file を残す新しい失敗の道はできない |
| `PrivateLedgerStore` | `private constructor(construct: symbol, dir, maxBytes, lockToken)` | 同じ。`open` は lock の file を書いた後で構築し、その後の失敗では `store.close()` で lock を外す（今の動作のまま） |
| `DurableOwnershipJournal` | `private constructor(construct: symbol, file, runId, fd, st, replay, fault)` | **fd の持ち主:** fd は `open` が開いて、構築に渡す。検査は fd を受け取る前（本文の最初）に行うので、偽の構築に渡された fd は呼び出し側のもののままで、journal はそれを閉じも使いもしない。`open` の中では正しい token なので、fd の漏れの新しい道はない。`randomBytes` による `session` の生成は検査の後になる |
| `PrivateVmConfigWriter` | `private constructor(construct: symbol, dir, repositoryRoot, identity, fault, observeBirth, runtimeValidationConfigs)` | `open` は構築の直後に `reconcile()` を呼ぶ。構築が検査を通る後でだけ reconcile が動くので、順序は変わらない。`#owned`、`#live` の初期化子は検査の前に動くが、参照は外に出ない |

---

## 3. `instanceof` の 7 か所の監査（Task 3）

| # | 場所 | 判断していること | 分類 | 今の look-alike への耐性 | token の後 | issued-object の同一性の検査は要るか |
|---|---|---|---|---|---|---|
| 1 | `runtime-validation-readiness.ts` 200 行 `registry instanceof PrivateRunRegistry` と `isHeld()`、`root`、`consumedNonces`、`audit` | 本番の evidence の `nonce_registry` | evidence の真正さ、資源の所有（lock） | `Object.create` と Proxy は `isHeld()` の private field で false。`new` は通る | `open` で作ったものだけが通る | **後で要る。** test root の registry と本番の root の registry を区別する印がない。WP6-5R で `openForRuntimeValidation` の由来の印を加えるときに、ここを brand の検査にする |
| 2 | `execution-gate.ts` 104 行 `registry instanceof PrivateRunRegistry` と `audit()`、`root` | B2 の gate の入力（registry が held か） | authority（B2 の gate）、資源の所有 | `audit()` の private field の参照で失敗し、`held = false` | 同上 | 不要（B2 の共有の gate なので触れない。token で十分） |
| 3 | `controller.ts` 51 行（`startRunAsync`） | ledger が private の store か | 型の分類（permit の検査の後） | 前に run の permit を消費する。本番の permit は出ない | 同上 | 不要（authority は permit） |
| 4 | `controller.ts` 64 行（`recoverRunAsync`） | 同上 | 型の分類（recovery の permit の後） | 同上 | 同上 | 不要 |
| 5 | `controller.ts` 75 行（`recoverRun`） | 同上 | 型の分類（recovery の permit の後） | 同上 | 同上 | 不要 |
| 6 | `measured-evidence.ts` 106 行 `f.store instanceof PrivateLedgerStore` | measured の要件 `durable_private_ledger` | evidence の真正さ | `read()` は try の中にあり、look-alike は missing になる | `open` で作ったものだけが通る | **後で要る。** test の directory の store も「durable private ledger」として通る（ほかの要件が満たせないので、今は measured にならない）。本番の root の由来の印が要る（WP6-5R） |
| 7 | `os-process-binding.ts` 515 行 `j instanceof DurableOwnershipJournal` と getter | HS-01 の intent の capability の発行 | 実行の identity、資源の所有 | getter の private field の参照で、`Object.create` と Proxy は false。`new` は通る（rule の名前は `journal_not_issued_durable_journal` だが、実際は「発行」を確かめていなかった） | `open` で作ったものだけが通る（実際に「発行済み」の意味になる） | 不要（token で十分。HS-01 の gate A は今も source only で拒否） |

**まとめ:** token の後は、7 か所とも `open` を通った instance しか受けない。`instanceof` を一斉に置き換える必要はない。本番の root の由来を区別する必要がある 2 か所（#1、#6）は、WP6-5R の設計に入れる。

---

## 4. 試験と mutation の計画（Task 4。実行しない）

**試験の file:** 新しい `test/stage2b-constructor-closure.test.ts`。OS の一時 directory の中の test root だけを使う（hardening の fixture の `privateRoot`、`tempDir`）。file を書くので `boundary.test.ts` の `WRITING_TESTS` に一行加える。直接の構築の試験は、存在しない架空の path を使い、method を呼ばない。

| ID | 対象 | 入力 | 期待 |
|---|---|---|---|
| DT1 | 4 class | 直接の `new`（token なし、古い引数の順、引数なし） | すべて `<name>_constructed_outside_open` |
| DT2 | 4 class | 偽の token（同じ説明文の `Symbol`、`Symbol.for`、`undefined`、`null`、文字列、object） | すべて例外 |
| DT3 | 4 class | `Reflect.construct`（別の `new.target` を含む） | 例外 |
| DT4 | 4 class | subclass の `super` | 例外 |
| DT5 | 4 class | class、prototype、正規の instance の own key に symbol の値がない。token の宣言は 1 つ、export なし、`Symbol.for` なし。検査は constructor の最初の文。`new <Class>(CONSTRUCT,` は 1 か所 | 静的な検査と実行時の検査が通る |
| DT6 | registry | `Object.create(PrivateRunRegistry.prototype)`、正規の instance の Proxy | `isHeld()` は false。readiness の `nonce_registry` は NOT_VERIFIED。execution-gate の判断は `registry_not_held` |
| DT7 | ledger store | `Object.create`、Proxy | measured-evidence で `durable_private_ledger` が missing。`startRunAsync` は permit で先に拒否（今と同じ rule） |
| DT8 | journal | `Object.create`、Proxy | `issueHs01IntentCapability` は `journal_not_issued_durable_journal` |
| DT9 | 4 class | 正規の `open`（test root、test の dir）で作る | 今と同じに動く。既存の試験（registry 14 file、ledger 3、journal 4、writer 2）がそのまま通る |
| DT10 | registry、ledger | test root でない架空の path で `open` | 今と同じ `production_private_ledger_write_not_authorized`（存在する、所有者の 0700 の、OS の一時 directory の外の directory は試験で作れないので、`checkRoot` の順序の試験は既存の試験のとおり） |
| DT11 | registry | 二つの session（同じ test root で二度 `open`） | 二つ目は `registry_locked`（今と同じ）。lock の token は random のまま |
| DT12 | journal | 正規の `open` の後、`close` で fd が閉じる。偽の構築に渡した fd（test の dir の中で試験が開く）は、例外の後も呼び出し側が閉じられる（journal は触れていない） | fd の持ち主が変わらない |
| DT13 | B2 | pin した `stage2b-refusal-boundary.test.ts`、`stage2b-entry-admission.test.ts`、`async-orchestrator.test.ts`、`execution-orchestrator.test.ts`、`durable-ownership.test.ts`、`os-process-binding.test.ts`、`vm-config-writer.test.ts` | すべて不変で pass。pin の hash は不変 |

**mutation（実装の後）:**

| ID | 変更 | 検出すべき試験 |
|---|---|---|
| DM1〜DM4 | 4 class それぞれの token の検査を消す | DT1〜DT4 |
| DM5 | registry の検査を説明文の比較に弱める | DT2 |
| DM6 | ledger の token を `Symbol.for` にする | DT2、DT5 |
| DM7 | journal の検査を fd の代入の後に移す | DT5 |
| DM8 | writer の token を export する | DT5 |
| DM9 | registry の構築の token と lock の token を同じ引数にする（呼び出し側の token で lock の検査が通る） | DT1、DT11 |
| DM10 | `open` の `checkRoot` を外す（authority の迂回） | DT10、既存の試験 |
| DM11 | writer の `open` で reconcile を構築の前に移す | 既存の `vm-config-writer.test.ts` |
| DM12 | `controller.ts` の `instanceof` を外す | 既存の試験（permit の後の `ledger_store_not_private`） |

すべての mutation は戻し、src の hash を前と比べる。

---

## 5. pin した試験と B2 の回帰の評価

| 項目 | 評価 |
|---|---|
| pin した 2 試験 | どちらも `new` を使わず、4 つの file の source の文字列も検査しない。変更は不要の見込み。実装の WP で hash と pass を確かめる |
| `check.test.mjs` の定数の pin（585、586 行） | 定数の行は変えない |
| `boundary.test.ts` の既存の規則 | 149〜151、519、536、922 行は token の追加で変わらない。`WRITING_TESTS` に新しい試験の file を加える（変更） |
| B2 の `PrivateRunRegistry.open`、`PrivateLedgerStore.open` | 本文を変えない。constructor の呼び出しに token を一つ加えるだけ |
| B2 の判断 | execution-gate、controller、measured-evidence、HS-01 の拒否の rule と順序は同じ。look-alike の扱いは同じか強くなる（`new` が閉じる） |
| 既存の試験 | 4 つの class を `new` で作る試験はない（`grep` で確認）。構築を変えても既存の試験は変わらない見込み |

---

## 6. 実装の gate と最小の patch の計画（Task 5）

### 6.1 file ごとの blocker

| file | 今ある承認 | 足りないもの | 判断 |
|---|---|---|---|
| `src/run-registry.ts` | Policy の例外の path（`production_private_ledger_write`）。その allowed は `private_data_root_configuration` | (1) この WP の実装の Human の承認（HDR-36a）。(2) constructor の強化が `private_data_root_configuration` の範囲に入るかの解釈（HDR-36b）。(3) B2 と共有する class の変更が「B2 の共有の gate を変えない」に入るかの確認（HDR-36c） | **変更しない（NO-GO）** |
| `src/private-ledger-store.ts` | 同じ例外の path | 同じ (1)(2)(3) | **変更しない（NO-GO）** |
| `src/ownership-journal.ts` | 同じ例外の path | 同じ (1)(2)(3) | **変更しない（NO-GO）** |
| `src/vm-config-writer.ts` | WP2（HD-0001、`production_vm_config_write` の例外）で書いた隔離 module。B2 と共有しない | (1) この WP の実装の Human の承認（HDR-36a）。Policy の追加の解釈は要らない見込みだが、`ISOLATED_MODULES` の変更の review が要る | **変更しない（NO-GO）**。4 つの中で blocker は最も少ない |

WP6-1c の承認は「この 4 つの class は変えない」だった。この WP の指示も文書だけなので、どの file も変えていない。

### 6.2 最小の patch の計画（Human の review のため。適用しない）

| file | 変更（すべて constructor の周りだけ） |
|---|---|
| `src/run-registry.ts` | `const CONSTRUCT = Symbol('private-run-registry');`。constructor を `(construct: symbol, root: string, repositoryRoot: string, lockToken: string)` にし、最初の文で `if (construct !== CONSTRUCT) throw new Error('private_run_registry_constructed_outside_open');`。`#token = lockToken`。338 行を `new PrivateRunRegistry(CONSTRUCT, options.root, options.repositoryRoot, token)` |
| `src/private-ledger-store.ts` | 同じ形（`'private-ledger-store'`、`private_ledger_store_constructed_outside_open`）。136 行 |
| `src/ownership-journal.ts` | 同じ形（`'durable-ownership-journal'`、`durable_ownership_journal_constructed_outside_open`）。217 行 |
| `src/vm-config-writer.ts` | 同じ形（`'private-vm-config-writer'`、`private_vm_config_writer_constructed_outside_open`）。287 行 |
| `test/stage2b-constructor-closure.test.ts`（新規） | DT1〜DT12 |
| `test/boundary.test.ts` | `WRITING_TESTS` に一行。DT5 の静的な規則を入れるなら、ここか新しい試験の file に置く（別の review） |

変えないもの: `open` の本文、例外の rule、定数、index、`instanceof` の 7 か所、Policy、pin した試験。

---

## 7. 残る所見

| ID | 重さ | 内容 |
|---|---|---|
| N-P1-11（4 class） | P1 | §1.1。実装は HDR-36a〜c の後 |
| N-P1-14（新規） | P1 | `PrivateRunRegistry.beginRun` は registry への追記と directory と file の作成の**後で** `openPrivateLedgerStore` の検査に失敗する。`new` で作った registry では、拒否の前に書き込みが残る（推定。NOT_RUN）。token で `new` を閉じれば到達できなくなる。`open` を通った registry では、root は既に `checkRoot` を通っているので問題にならない |
| N-P2-3（新規） | P2 | `os-process-binding.ts` の rule の名前 `journal_not_issued_durable_journal` は「発行」を確かめていなかった。token の後は名前と意味が合う |
| N-P2-4（新規） | P2 | 本番の root の由来の印がない（§3 の #1、#6）。WP6-5R で扱う |
| HDR-31 | P0（実行） | registry の置き場所と closed layout の矛盾 |
| 実行に対する P0 | P0 | 鍵が空、HD-0001、HDR-18 ほか |
| N-P1-12、N-P1-13 | P1 | WP6-2 の設計のまま |

---

## 8. 推奨

| 対象 | 推奨 |
|---|---|
| WP6-1d の実装 | **NO-GO。** 4 つの file すべてに、この WP の Human の承認がない（HDR-36a）。3 つは Policy の例外の path の解釈（HDR-36b）と B2 の共有の確認（HDR-36c）も要る |
| 承認された場合 | §6.2 の patch と §4 の試験と mutation で、constructor の周りだけを変える。`vm-config-writer.ts` を先に、または 4 つを一つの WP で行うかは Human が決める |
| `instanceof` の置き換え | 今は不要（HDR-36d の答え: そのままにする）。#1 と #6 は WP6-5R |
| WP6-2 | 始めていない（HDR-33、HDR-36e の後） |
| 実行 | NO-GO |

**Human の決定の項目:**

| ID | 決定 |
|---|---|
| HDR-36a | 4 つの class に構築の token を入れる実装を承認するか（4 つまとめてか、`vm-config-writer.ts` を先にするか） |
| HDR-36b | `run-registry.ts`、`private-ledger-store.ts`、`ownership-journal.ts` の constructor の強化を、`production_private_ledger_write` の例外の path の中の code の変更（allowed `private_data_root_configuration`）として扱ってよいか |
| HDR-36c | B2 と共有する 3 つの class の constructor だけの変更を、「B2 の共有の gate を変えない」の範囲と認めるか |
| HDR-36d | `instanceof` の 7 か所はそのままにする（本文の推奨）。#1 と #6 の由来の印は WP6-5R で扱う、でよいか |
| HDR-36e | WP6-1d と WP6-2 の順序 |

この作業は文書だけで終える。実装は Human の許可なしに始めない。
