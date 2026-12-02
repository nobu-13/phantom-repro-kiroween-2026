# Stage 2B WP6-4B2 — HD-0018 Pre-Decision Safety Closure Review

- 状態: **設計と静的な Source Review だけ・未承認・未実装・未実行**。HD-0018 は **DRAFT のまま**。
- Implementation: NO-GO。Test / Mutation Execution: NO-GO。Policy Modification: NO-GO。Production Authority / Execution: NO-GO。
- この文書のために Source・Test・Policy・既存の Decision・既存の設計書は変更していない。Test・Mutation・Lima・VM・Guest・Network・実 OS の process は実行していない。production private root には access していない。
- 根拠の区分: **VERIFIED BY SOURCE**（`41d0870` の source を今回読んだ）、**VERIFIED BY PREVIOUS TEST EVIDENCE**（HD-0009〜HD-0016 の合成の試験。production の Evidence ではない）、**NOT_TESTED**、**NOT_PROVEN**、**OPEN**。
- 「すべての任意の code を防げる」とは主張しない。

## 1. Executive Summary

1. **N-P1-12:** 推奨は **案 B（人間が起動する固定の Shell Wrapper が、Node.js の起動の前に環境・引数・binary・import の閉包を検証する）**。L-2（launcher の中の `execArgv` / `NODE_OPTIONS` の検査）は、preload の code が launcher より先に動くので**防御にならない**。L-2 は記録のための二次の検査に格下げする。さらに、launcher の import graph は `node_modules` の symlink（`@phantom-repro/verifier-core`）と npm の package（`canonicalize`）を通る（VERIFIED BY SOURCE）。そのため B に「閉包の file の SHA-256 manifest の照合」を含める。案 C（process の分離）は、Kiro が production を起動しない今の運用では追加の効果が小さく、変更が大きいので DEFER。
2. **F-64B-16 / F-64B-17:** Run の状態を **durable な証拠だけ**で `NOT_STARTED` / `CLEANED` / `RECOVERY_REQUIRED` / `UNKNOWN` に分ける規則を定めた（§4.3）。中心は次の 2 つ。
   - production の RV の transport は、**durable な ownership journal が attach されていない限り command を 1 つも通さない**ことを不変条件にする。今の supervisor は journal がないと `log` が `true` を返し、start を記録なしで要求する（VERIFIED BY SOURCE、`async-process-supervisor.ts` 280〜282 行）。
   - `RUN_OPENED`・`ADMISSION_DECIDED` を最初の command の前に書く（write-ahead）。
   この 2 つで「ledger が空」と「journal が空」が独立した 2 つの durable な証拠になり、両方が空のときだけ `NOT_STARTED` として閉じてよい。`NO_LEDGER_RECORDS` は成功の証拠として数えない。
3. **Partial Initialization（`RUN_REGISTERED_AT` の直後の失敗）:** 今の registry には回収の API がなく、audit が `registered_run_directory_missing` などで以後の run を**永久に拒否する**（fail closed、VERIFIED BY SOURCE）。履歴を改変しない回収として、**R3（registry の root を新しく初期化し、古い root を read-only の Evidence として保存する）** を当面の人間の手順として推奨する。署名が registry の anchor を束縛するので、古い grant の replay は新しい root で通らない（VERIFIED BY SOURCE、`run-registry.ts` 34〜35 行の注。署名の検証の本体は今回読んでいない）。append-only の新しい registry 記録（R2）は DEFER。
4. **F-64B-14:** 推奨は **案 B（writer に read-only の不在確認の API を足す）**。不在は「今の状態」なので crash の後に何度でも観測し直せる。過去の削除の出来事を tombstone で記録する案 C は、B2 と共有する writer の on-disk の形式を変える。既存の 3 条件のうち `publishedDigest === undefined` は、削除が成功した entry では 1 から自動的に成り立つので、独立した証拠にならない（VERIFIED BY SOURCE）。
5. **最終の推奨:** この Review は GO（独立監査へ）。HD-0018 は、§10 の修正を反映した上で人間が判断する。β1・β2 の実装、Production Authority、Production Execution は **NO-GO**。

## 2. Audited Baseline

| 確認 | 結果 | 根拠 |
| --- | --- | --- |
| HEAD | `41d08709393e23be8f3d6107c65e076885db7d63`（branch `review/stage2b-wp6-4b1`） | `git rev-parse HEAD` |
| `origin/review/stage2b-wp6-4b1`（手元の参照） | `41d0870`（人間の push を確認） | `git rev-parse` |
| 作業ツリー | 追跡外の従来の 4 件だけ | `git status --porcelain` |
| Policy の SHA-256 | `24366323ad6cbc0e47102ae1cd47e3c1dd281b47b93a8c4e433d5e3bff701755` | `shasum -a 256` |
| 前提の文書 | `stage2b-wp6-4b2-production-authority-final-review.md`（以下「最終 Review」）、`stage2b-wp6-4b2-f12-hdb-review.md` | 変更していない |

## 3. N-P1-12 Decision — Launcher Safety Boundary

### 3.1 既存の L-1〜L-6 の評価

| # | 最終 Review の条件 | 評価 |
| --- | --- | --- |
| L-1 | launcher の import graph の固定 | **必要だが不十分。** 固定は「どの file を import するか」を固定するだけで、file の内容と解決の経路を固定しない。`@phantom-repro/verifier-core` は `node_modules/@phantom-repro/verifier-core → ../../packages/verifier-core` の symlink で解決され、`verifier-core/src/digest/digest.ts` は npm の `canonicalize` を import する（VERIFIED BY SOURCE）。どちらも同じ user が書き換えられる |
| L-2 | launcher の中で `process.execArgv` と `NODE_OPTIONS` を確かめる | **防御にならない。** `NODE_OPTIONS=--require …` や `--import …` の code は、launcher の最初の文より前に同じ process で動く。preload の code は検査の関数・`process.env`・`process.execArgv` を書き換えられる。記録のための二次の検査に格下げする |
| L-3 | Kiro・開発の process から起動しない | 必要。Policy の `human_terminal_runtime_validation_one_vm` と boundary で固定（既存） |
| L-4 | 鍵・flag・adapter・pin の値は HD-0021 まで空・false | 必要（既存の const の値、VERIFIED BY SOURCE（最終 Review）） |
| L-5 | production の object の発行関数は各 1 か所 | 必要（static） |
| L-6 | `src/testing/` と production の module の相互の import の禁止 | 必要（既存の boundary） |

### 3.2 3 案の比較

| 観点 | A. 今の方式 + launcher の中の検査 | B. 人間が起動する固定の Shell Wrapper（Node.js の起動の前の検証） | C. 実行の process の分離 + 最小の import graph の専用 launcher |
| --- | --- | --- | --- |
| 脅威モデル | 攻撃者は同じ user の権限で動く code（Kiro の process、開発の tool、依存の package）。launcher の process に入れれば production の object に触れる | A と同じ。Wrapper は Node.js が動く前に、環境・引数・binary・閉包の file を検証する | B に加え、production の object を持つ process を最小の code だけの子 process に閉じる |
| 防げる攻撃 | 静的な import の誤り（graph の外の module の import）。launcher の起動の後に読み込まれる code | A に加え: `NODE_OPTIONS`・`NODE_PATH`・`DYLD_*` などの環境からの注入（`env -i` で空にする）、`--require` / `--import` / `--loader` などの引数（Wrapper が引数を固定する）、PATH の乗っ取り（絶対 path だけを使う）、閉包の file（`node_modules` の symlink の先と `canonicalize` を含む）の書き換え（manifest の SHA-256 の照合）、Node.js の binary の差し替え（pin の SHA-256 の照合） | B に加え: 親 process（launcher の UI や記録の code）の誤りが production の object に触れること |
| 防げない攻撃 | preload による注入（§3.1 の L-2）。閉包の file の書き換え | Wrapper 自体の差し替え（人間が起動の前に Wrapper の SHA-256 を確かめないと防げない）。照合と `exec` の間の差し替え（TOCTOU）。同じ user の process による実行中の干渉（debugger の attach、`/proc` 相当、file の書き換え）。Node.js の built-in と pin した binary の欠陥。人間の誤った起動 | B と同じ。子 process の閉包の中の code |
| 実装の複雑さ | 小 | 中（Wrapper 1 file、閉包の manifest の生成と照合、boundary の試験） | 大（process 間の受け渡し、終了と cleanup の確認、2 つの entry） |
| 運用の負荷 | 小 | 中（人間が Wrapper の SHA-256 を確かめ、決まった 1 行で起動する） | 中〜大 |
| 既存の Architecture への影響 | なし | launcher（WP6-9、未着手）の起動の方法だけ。src の authority の鎖は変えない | WP6-9 の設計が大きく変わる。production の object の受け渡しの口が増える |
| 推奨 | 不採用（単独では） | **採用を推奨** | **DEFER**（B の後に必要性を判断） |
| Human Risk Acceptance の対象 | — | 下の §3.4 | — |

### 3.3 案 B の設計（NOT_TESTED、実装は承認の後）

- Wrapper は `tools/` の外の固定の 1 file（置き場所は OPEN）。人間は次の形で起動する（例。値は OPEN）:
  `/usr/bin/env -i /bin/sh /<absolute>/rv-launch.sh <grant-file>`
  - `env -i` で、人間の shell から継承した環境（`NODE_OPTIONS`、`NODE_PATH`、`DYLD_INSERT_LIBRARIES`、`BASH_ENV`、`ENV` ほか）を Wrapper の前に空にする。Wrapper は非対話の `/bin/sh` で動かす。`/bin/sh` が非対話のときに起動の file を読まないことは NOT_PROVEN（macOS の `/bin/sh` の実体に依存）。
- Wrapper の手順（各段の失敗で何もせずに終了）:
  1. `PATH=/usr/bin:/bin` を固定し、以後は絶対 path だけを使う。
  2. 環境に予期しない変数がないことを確かめる（allowlist は `PATH`、`HOME`、`LANG` 程度、OPEN）。
  3. pin した Node.js の binary の SHA-256 を照合する（`approved_runtime` と同じ値）。
  4. launcher の閉包の manifest（file の path、SHA-256、symlink の先）を照合する。`node_modules/@phantom-repro/verifier-core` の symlink の先と `node_modules/canonicalize` を含める。
  5. `exec /<pinned>/node --disable-warning=… <launcher.ts> <grant-file>` の固定の引数で起動する（引数の追加を受けない）。Node.js の flag の集合は OPEN（型の除去の方式を含む）。
- launcher の中の L-2 は残すが、防御として数えない（記録の項目）。
- 人間が起動の前に Wrapper の SHA-256 を、署名済みの grant または人間の手元の記録と照合する。Wrapper は repository の中にあれば同じ user が書き換えられるため、照合は人間の手順に含める。

### 3.4 Human Risk Acceptance の対象（案 B）

| 項目 | 区分 |
| --- | --- |
| Wrapper 自体の差し替え（人間の照合で狭める） | NOT_PROVEN |
| 照合と `exec` の間の file・binary の差し替え（TOCTOU） | 防げない |
| 実行中の同じ user の process による干渉（debugger、file の書き換え、signal） | 防げない（既存の Limits） |
| pin した Node.js と built-in の欠陥 | NOT_PROVEN |
| `/bin/sh` の起動の file と環境の扱い | NOT_PROVEN |
| 人間の誤った起動・誤った grant への署名 | 防げない。grant の範囲（1 VM、期限、operation）で影響を限る |

## 4. F-64B-16 / F-64B-17 Decision — Durable Evidence

### 4.1 今の順序（VERIFIED BY SOURCE）

| 段 | 内容 | file・行 |
| --- | --- | --- |
| 1. Registry の audit | 以前の run がすべて閉じていることを確かめる | `run-registry.ts` 533〜590（`audit`）、598〜600（`beginRun` の中） |
| 2. Nonce の消費と登録 | `RUN_REGISTERED_AT {runId, nonce, wallEpochMs, uncertaintyMs}` を 1 行で append、fsync、clock の head を書く | 603〜609、`#append` 398〜415 |
| 3. Session の active | `#active = runId` | 611 |
| 4. Run の directory | `mkdirSync`、`chmodSync` | 612〜614 |
| 5. 空の ledger と journal | `OPEN_NEW`（`O_EXCL`）で作成、fsync、dir fsync、runs の dir fsync | 617〜626 |
| 6. Journal と ledger store を開く | `openJournal`、`openPrivateLedgerStore`（ledger の lock を `O_EXCL` で作る） | 628〜629、`private-ledger-store.ts` 133〜154 |
| 7. （RV の authorization の場合）消費の確認 | `authorizeRuntimeValidationCore` が `beginRun` を呼び、throw は `consumption_failed` | `runtime-validation-authorization.ts` 163 |
| 8. TEST の driver の S4 | permit → `preflight('RUN')`（`version`・`list` の 2 command）→ **その後に** `RUN_OPENED`・`ADMISSION_DECIDED`・2 つの TRANSITION | `runtime-validation-phase-b-driver.ts` 123〜150 |
| 9. Closure / Recovery | `closeRun`（空の ledger は `cleaned` / `NO_LEDGER_RECORDS`）、`recordRecovery`（同じ） | `run-registry.ts` 633〜652、677〜694 |

- B2 の前提: audit の注は「A registered run without any ledger record created nothing (write-ahead)」（569 行）。**TEST の driver の S4 はこの前提を破る**（F-64B-17）。B2 の orchestrator は、process が残りうる間と writer の `recoveryRequired()` が false でない間は run を閉じない（`async-execution-orchestrator.ts` 191〜205 行）。ただし判定は memory の中の値（`unconfirmedProcesses`、`unresolvedOwnerships`）。
- Supervisor: START_INTENT を fsync してから start を要求し、append の失敗は start なし（`async-process-supervisor.ts` 568〜583 行）。**journal が attach されていなければ `log` は何も書かずに `true` を返す**（280〜282 行、「volatile, test-only use」）。journal の attach は最初の command の前の一度だけ（`attachJournal` 258〜261 行、`attachOwnershipJournal` は `#classifications.length === 0` を要る、`async-process-transport.ts` 140 行）。

### 4.2 Write-ahead の設計（production の driver、NOT_TESTED）

| 項目 | 設計 |
| --- | --- |
| 不変条件 J（新規） | production の RV の transport は、durable な journal が attach されていなければ command を通さない。`fromRunLease` で journal の attach を必須にし、`#executionPermitted` の RV の分岐で `ownershipJournalDurable === true` を毎回確かめる。これがないと「journal が空」は command の未発行の証拠にならない |
| 順序 | S3: transport の構築と journal の attach → S4: permit → **ledger に `RUN_OPENED`・`ADMISSION_DECIDED` を append（各 fsync）** → 読み直して 2 件だけであることを確かめる → `preflight`（`version`・`list`）→ `PREFLIGHT_OK`・`MATERIALIZED` |
| ledger の受理 | 空の ledger の最初は `RUN_OPENED` でなければならず、`RUN_OPENED` の後の状態は `preflight`、`ADMISSION_DECIDED` は `preflight` で受理される（VERIFIED BY SOURCE、`ledger.ts` 244〜249、262〜265 行）。この順序で `checkAppend` が受けることは NOT_TESTED |
| Ledger・Journal・Registry の整合 | registry: 登録済み・未 close。ledger: `RUN_OPENED` 以降。journal: command の数だけ START_INTENT。3 つは別の file で、1 つの atomic な操作ではない（NOT_PROVEN）。不一致は §4.3 の分類で UNKNOWN か RECOVERY_REQUIRED になる |
| `RUN_OPENED` の書き込みの失敗 | command は発行しない。ledger を読み直し、(a) 0 bytes なら NOT_STARTED の候補、(b) 途中の行や想定外の内容なら UNKNOWN。lease は permit を FAILED で完了して RECOVERY_REQUIRED（ledger の内容を信用できないため）。ledger store は append の後に size を確かめ、違えば `ledger_size_mismatch_after_append`（`private-ledger-store.ts` 188〜201 行、VERIFIED BY SOURCE） |
| Partial Initialization Failure | §4.4 |
| Crash Recovery | lease と driver は memory だけなので、crash の後は durable な file だけで §4.3 の分類を行う。ledger の lock（`run-ledger.lock`）と registry の lock は残り、自動では壊さない（`private-ledger-store.ts` 8 行、`run-registry.ts` 6 行の注） |
| TEST の driver | F-64B-17 を TEST の driver でも直すかは OPEN（HD-0018 の 12）。直さない場合、TEST の driver の空の ledger は §4.3 の NOT_STARTED の根拠に使わない |

### 4.3 Empty Ledger と Run の分類（durable な証拠だけ、NOT_TESTED）

in-memory の Observation（gate の観測、`unconfirmedProcesses`、lease の状態）は分類の**根拠にしない**。補助の情報として記録するだけ。

| 分類 | 必要十分の条件（すべて disk から読み直す） | Closure | Evidence |
| --- | --- | --- | --- |
| **NOT_STARTED** | (1) registry に登録済みで未 close。(2) run の directory が owner-only の plain directory。(3) ledger の file があり **0 bytes**。(4) journal の file があり、replay が ok で、**記録が 0**（torn の行もない）。(5) 不変条件 J が static と試験で成り立つ版の code で実行された run（版の識別は launcher の manifest の digest、OPEN）。(6) 構成の directory に、この run の名前の file・intent・owned・tmp がない（§5 の不在の確認）。(7) run の ledger の lock がない、または今の session が持つ | registry の `closeRun`（記録は既存の `cleaned` / `NO_LEDGER_RECORDS`） | RV の Evidence では **NOT_STARTED**。trial は NOT_RUN。**PASS・CLEANED として数えない。**`NO_LEDGER_RECORDS` は「ledger に記録がない」ことだけを表し、成功の証拠ではない |
| **CLEANED** | ledger の replay が ok で状態が `cleaned`、outstanding 0。journal の replay が ok で未解決 0。構成の file の不在の確認が PASS。registry の `RUN_CLOSED` の `ledgerDigest` が ledger の `lastDigest` と一致 | 既存の正常系・no-effect closure | CLEANED |
| **RECOVERY_REQUIRED** | 証拠は読めるが、effect が残りうる: journal に未解決の記録、ledger に資源・outstanding、ledger が `recovery_required` か非終了の状態、writer の problem（REPLACED、ORPHAN_PUBLISHED、CLEANUP_FAILED ほか）、ledger は空だが journal に記録がある | 自動では閉じない。人間が回収し `recordRecovery` | RECOVERY_REQUIRED |
| **UNKNOWN** | 証拠が欠ける・読めない・壊れている: run の directory がない、ledger の file がない、journal がない・torn（`ownership_journal_incomplete`）・壊れている、registry の chain が壊れている、ledger の lock が他の session のもの、条件 (5) を確かめられない | 自動では閉じない。人間の Recovery（§4.4） | UNKNOWN（NOT_STARTED にも RECOVERY_REQUIRED にも寄せない） |

- 優先の順序: UNKNOWN → RECOVERY_REQUIRED → CLEANED → NOT_STARTED。1 つの run が複数に当たれば前のものを採る。
- 永続の証拠が不十分なら、必ず人間の Recovery を要る。
- `RUN_OPENED` を後から書いて閉じることはしない。
- F-64B-16 の扱い（HD-0018 の 11）: 最終 Review の推奨 **(ii)（registry の形式を変えず、RV の側で `NO_LEDGER_RECORDS` を NOT_STARTED と読む）** を維持する。ただし (ii) は §4.4 の Partial Initialization を解決しない。

### 4.4 Recovery — `RUN_REGISTERED_AT` の直後の失敗

**今の振る舞い（VERIFIED BY SOURCE）:**

| 失敗の位置（§4.1） | 残る状態 | 今の API での扱い |
| --- | --- | --- |
| 段 2 と段 4 の間（`mkdir` の失敗）、または段 5 の dir fsync の前の電源断で directory の entry が消えた | registry に登録・nonce 消費済み、directory なし | audit は `registered_run_directory_missing`（549〜552 行）で以後の run を拒否する。`closeRun` は ledger の file を要る（637 行）。`openRunForRecovery` も directory を開く。**回収の API はない** |
| 段 5 の途中（ledger だけある、journal がない） | directory あり、journal なし | audit は `ownership_journal_missing`（285 行、`journalState`）。`recordRecovery` は `assertOwnershipResolved` で journal を要る |
| 段 6 の失敗（journal は開いたが ledger store が throw） | file はある。ledger の lock が残る場合がある | audit は `run_ledger_lock_present`（554 行）。`openRunForRecovery` は `stale_run_ledger_lock`（671 行）。lock は token を知る人間だけが `breakPrivateLedgerLock` 相当で外せる（`private-ledger-store.ts` 257〜259 行） |
| 同じ session の中 | `#active = runId` のまま | 次の `beginRun` は `session_run_already_active`（598 行）。session を閉じると registry の lock は token が一致すれば外れる（709〜711 行） |

**回収の案:**

| 案 | 内容 | 履歴の改変 | 評価 |
| --- | --- | --- | --- |
| R1 | 人間が欠けた directory・空の file を手で作り、`openRunForRecovery` → `recordRecovery` | 改変はしないが、**存在しなかった Evidence を後から作る** | 不採用（Evidence の偽装になる） |
| R2 | registry に append-only の新しい記録（例 `RUN_ABANDONED {runId, reason, observedDigest}`）を足し、人間の署名つきの回収の許可でだけ書く。replay と audit がこれを「閉じたが cleaned ではない」と扱う | 改変なし（追記だけ） | 正しいが、B2 と共有する registry の形式・replay・audit の変更。HD が要る。**DEFER** |
| R3 | 今の registry の root を read-only の Evidence として残し、新しい private root で registry を初期化する（新しい `CLOCK_INITIALIZED` = 新しい anchor） | 改変なし（古い root は削除も編集もしない） | **当面の人間の手順として推奨**。code の変更は要らない。新しい anchor に対して grant を署名し直す必要がある。古い grant は anchor が違うので新しい root で通らない（VERIFIED BY SOURCE: 34〜35 行の注。署名の検証の本体の再読は OPEN） |

**R3 の手順（案、人間が行う。Kiro は実行しない）:**

1. Lock: 古い root の `registry.lock` と run の ledger の lock を**外さない**（Evidence として残す）。
2. Nonce: 古い nonce は古い root で消費済み。新しい root には古い nonce の記録がないが、古い grant は anchor が違うので使えない。新しい grant は新しい nonce で署名する。
3. Registry Chain: 古い `registry.jsonl` と clock の head を変更しない。SHA-256 を記録する。
4. Ledger・Ownership Journal: 古い run の directory（あれば）を変更しない。journal に START_INTENT があれば、OS の process の残りを人間が確かめる（このとき UNKNOWN / RECOVERY_REQUIRED）。
5. Reconciliation: 構成の directory を writer の `reconcile()` で読み、問題があれば Evidence として記録する。
6. Human Recovery の記録: 古い root の path、各 file の SHA-256、分類（§4.3）、理由を人間の記録（Decision または worklog）に残す。
7. 新しい root の初期化は、Policy と HD の範囲（`production_private_ledger_write`、HD-0021）の中でだけ行う。

- 制約: R3 を使うたびに anchor が変わり、署名の手間が増える。頻繁に起きるなら R2 が要る（OPEN）。

## 5. F-64B-14 Decision — Config Cleanup

### 5.1 既存の契約の再確認（VERIFIED BY SOURCE、`vm-config-writer.ts`）

| API | 契約 | 不在の証明になるか |
| --- | --- | --- |
| `removeOwned()` 645〜686 | directory の identity が変わっていれば何も消さずに全部を返す（`DIRECTORY_REPLACED`）。entry ごとに `#fileMatches`（regular owner file、device / inode、birth、内容）を確かめ、違えば `REPLACED` で残す。一致すれば unlink → memory の owned から削除 → descriptor を閉じる → dir fsync → owned の記録を unlink → dir fsync。後半の失敗は `#dirty` | 戻り値の空は「memory の owned に残りがない」こと。dir fsync や owned の記録の削除に失敗しても空のことがある |
| `recoveryRequired()` 619〜622 | `#dirty` か problem があれば true | 失敗の検出。不在の直接の観測ではない |
| `publishedDigest(file)` 637〜641 | memory の owned にあり `#fileMatches` が真なら digest、それ以外は `undefined` | **memory の owned から消えた entry は常に `undefined`。** 削除が成功した entry では `removeOwned()` の結果から自動で成り立つので、独立の証拠ではない |
| `reconcile()` 478〜（`open` から） | owned の記録と file の組を分類。「owned の記録、file なし」は stale の記録として削除（cleanup の途中の中断） | 再起動の後の分類 |
| path | `#nameOf` は `path.dirname(file) === dir` だけを受ける（348〜353 行）。作成は `O_EXCL | O_NOFOLLOW` | path の外の file は扱えない |
| `RuntimeValidationConfigWriter` | `publishedDigest`、`recoveryRequired`、`removeOwned` だけを出す（`runtime-validation-config-writer.ts` 132〜144 行）。`verify` は出さない | — |

### 5.2 3 案の比較

| 観点 | A. 既存の 3 条件のみ | B. writer に read-only の不在確認の API を足す | C. 削除と durable な削除の証明（tombstone）を 1 つの操作にする |
| --- | --- | --- | --- |
| Path / Symlink | 既存のまま | `#nameOf` を通る名前だけ。`lstat` で判定し、symlink を含む何かがあれば「不在でない」（fail closed） | 既存 + tombstone の作成に `O_EXCL | O_NOFOLLOW` |
| Directory Identity | `removeOwned` の最初だけ | 呼ぶたびに `#dirUnchanged()`。変わっていれば「不在でない」 | 既存と同じ |
| Device / Inode | 削除の前の照合だけ | 不在の判定には要らない（何もないことを見る） | tombstone に削除した file の identity を記録 |
| Atomicity | なし | 判定は read-only の観測で、atomic な操作を作らない | unlink と tombstone の作成は 1 つの atomic な操作にならない（NOT_PROVEN） |
| fsync | 既存 | 判定の前に dir fsync は要らない（観測だけ）。`removeOwned` の dir fsync の失敗は `recoveryRequired()` で見る | tombstone の fsync と dir fsync が増える |
| TOCTOU | 未対応 | 判定の後に同じ user が file を作れる（防げない）。判定は「その時点で不在」だけを主張する | 同じ |
| Crash Recovery | 再起動の後は memory の owned がないので 3 は無意味 | **不在は今の状態なので、crash の後に何度でも観測し直せる。**`open`（`reconcile`）の後に同じ API を呼ぶ | tombstone が過去の削除を示すが、reconcile が tombstone を知らないと `UNEXPECTED`（recovery required）になる |
| 既存の writer との互換 | 互換 | 互換（read-only の method の追加だけ。on-disk の形式は変えない） | **非互換**（新しい記録の種類。B2 と共有する reconcile の分類を変える） |
| TEST / Production | 両方 | 両方（同じ `PrivateVmConfigWriter` の method を RV の wrapper が出す） | 両方。ただし B2 の writer の利用者にも影響 |
| Authority の拡大 | なし | **なし**: 戻り値は真偽値（または閉じた理由の値）だけ。file を作らず・消さず・path を外に出さず、directory の外の名前を受けない | 書き込みの操作が増える |
| 推奨 | 不採用（不在を示さない） | **採用を推奨** | 不採用（変更が大きく、互換を壊す） |

### 5.3 案 B の契約（NOT_TESTED、実装は承認の後）

```ts
// 案（未実装）。PrivateVmConfigWriter と RuntimeValidationConfigWriter の両方に read-only の method を 1 つ。
// 'ABSENT' は、呼んだ時点で次のすべてが成り立つことだけを主張する（TOCTOU は防がない）。
type ConfigAbsence = 'ABSENT' | 'NAME_INVALID' | 'DIRECTORY_REPLACED' | 'ENTRY_PRESENT' | 'RECORD_PRESENT' | 'STILL_OWNED' | 'RECOVERY_REQUIRED';
confirmAbsent(file: string): ConfigAbsence
//  1. #nameOf(file) が名前を返す（でなければ NAME_INVALID）
//  2. #dirUnchanged()（でなければ DIRECTORY_REPLACED）
//  3. lstat(<dir>/<name>) が ENOENT（何かがあれば、symlink でも ENTRY_PRESENT）
//  4. .<name>.intent と .<name>.owned が lstat で ENOENT、.<name>.tmp-* がない（でなければ RECORD_PRESENT）
//  5. memory の owned に <name> がない（でなければ STILL_OWNED）
//  6. recoveryRequired() が false（でなければ RECOVERY_REQUIRED）
```

- Cleanup の成功は `removeOwned()` が空、かつ `confirmAbsent(pub.path) === 'ABSENT'`。既存の `publishedDigest === undefined` は条件から外す（独立の証拠でない）。
- Crash の後: writer を `open`（`reconcile`）し直して `confirmAbsent` を呼ぶ。必要な名前は path の規則 `${configDir}/${vmName}.yaml`（driver 167 行、VERIFIED BY SOURCE）から決まる。`configDir` は lease の host binding、`vmName` は resourceId から決まるが、どちらも **ledger に durable に記録されていない**。crash の後にこの名前を何から得るかは OPEN（案: `RUN_OPENED` の data に入れる。ledger の形式の変更なので別の判断が要る）。
- 責任の分界（最終 Review §5.2）は変えない: 所有と削除は writer、時点と判定は driver。

## 6. Source Evidence（今回読んだもの）

| file | 箇所 | 用途 |
| --- | --- | --- |
| `run-registry.ts` | 6〜35（layout・clock・anchor の注）、78〜87（audit の規則）、285（journal の欠落）、333〜341（registry の lock）、398〜415（`#append`）、533〜590（`audit`）、593〜629（`beginRun`）、633〜652（`closeRun`）、653〜671（`openRunForRecovery`）、677〜694（`recordRecovery`）、709〜711・719〜723（lock の解放と人間の解除） | §4 |
| `ownership-journal.ts` | 8〜23（形式・順序・replay・Limits）、173〜176、316〜321（append と fsync と size の照合） | §4 |
| `async-process-supervisor.ts` | 24〜29、218〜222、257〜266、280〜282（journal なしの `log`）、568〜583 | §4.1、§4.2 |
| `async-process-transport.ts` | 137〜147（`attachOwnershipJournal`、`ownershipJournalDurable`） | §4.2 |
| `async-execution-orchestrator.ts` | 183〜205（B2 の close の阻止の条件） | §4.1 |
| `private-ledger-store.ts` | 7〜11、133〜154、188〜201、257〜259 | §4.2、§4.4 |
| `ledger.ts` | 20〜24、213〜217、244〜249、261〜265 | §4.2 |
| `runtime-validation-phase-b-driver.ts` | 89〜105（begin）、123〜150（S4）、153〜173（S5・S6） | §4、§5 |
| `vm-config-writer.ts` | 1〜60（protocol・reconcile・Limits の注）、270〜274、307〜316、344〜353、355〜415（write）、466〜、478〜（reconcile）、619〜686 | §5 |
| `runtime-validation-config-writer.ts` | 132〜144 | §5 |
| `packages/verifier-core/package.json`、`packages/verifier-core/src/digest/digest.ts` | `exports` は `./src/index.ts`、`canonicalize` の import | §3 |
| `packages/runner-controller/src/*.ts`（`grep`） | `@phantom-repro/verifier-core` の bare specifier（`canonical-digest.ts` を含む 13 file）、`node:child_process` は `os-process-binding.ts` だけ | §3 |
| `node_modules/@phantom-repro/`（`ls -la`） | `verifier-core -> ../../packages/verifier-core` の symlink | §3 |
| root の `package.json` | `engines.node >=22.18.0`、試験は `node --test` で `.ts` を直接実行 | §3 |

## 7. Proposed Changes（すべて未実装。実装は別の承認）

| # | 変更 | file | 関係する HD |
| --- | --- | --- | --- |
| P-1 | 固定の Shell Wrapper と閉包の manifest（案 B） | 新規（置き場所 OPEN）、launcher（WP6-9） | HD-0018 の 8、HD-0021 |
| P-2 | 不変条件 J: RV の transport は durable な journal なしに command を通さない | `async-process-transport.ts`（`fromRunLease`、`#executionPermitted` の RV の分岐） | HD-0018 の 7、HD-0020 |
| P-3 | production の driver の S4 の write-ahead（`RUN_OPENED`・`ADMISSION_DECIDED` を command の前に） | production の driver（新規） | HD-0018 の 9・12、HD-0020 |
| P-4 | durable な証拠による Run の分類の純粋関数（入力は disk から読んだ値だけ） | RV の module（新規、場所 OPEN） | HD-0018 の 11、HD-0020 |
| P-5 | writer の `confirmAbsent`（read-only） | `vm-config-writer.ts`、`runtime-validation-config-writer.ts` | HD-0018 の 13、HD-0020 か別の TEST-only の HD |
| P-6 | Partial Initialization の R3 の人間の手順の文書化 | 手順書（文書だけ） | HD-0018 の 11 |
| P-7（DEFER） | registry の append-only の回収の記録（R2） | `run-registry.ts` | 将来の HD |

## 8. Verification / Mutation Plan（NOT_TESTED / NOT_EXECUTED）

### 8.1 Test

| ID | 対象 | 内容 | 種類 |
| --- | --- | --- | --- |
| T-SC-1 | P-1 | Wrapper の各段の失敗（環境の変数あり、引数の追加、Node.js の SHA-256 の不一致、manifest の不一致、symlink の先の変更）で launcher を起動しない | 合成（Wrapper を偽の binary と一時 directory で試す。実の Node.js での起動は NOT_PROVEN） |
| T-SC-2 | P-1 | manifest が launcher の閉包のすべての file（`node_modules` の symlink の先と `canonicalize` を含む）を覆う | static |
| T-SC-3 | P-2 | journal を attach しない RV の transport の `run` は adapter を呼ばない | 合成（production の object を作れない問題は最終 Review の T-FC-9 と同じ。OPEN） |
| T-SC-4 | P-2 | `#executionPermitted` の RV の分岐に `ownershipJournalDurable` の参照がある | static |
| T-SC-5 | P-3 | production の driver の S4 で、ledger の append が preflight の呼び出しより前 | static |
| T-SC-6 | P-3 | `RUN_OPENED` の append の失敗で command 0、lease RECOVERY_REQUIRED | 合成（fake の store） |
| T-SC-7 | P-4 | 分類の表（§4.3）の全行と境界（0 bytes と torn の 1 byte、journal 0 と 1、directory なし、lock の他 session）。優先の順序 | 合成（純粋関数、file system なし） |
| T-SC-8 | P-4 | 分類の関数が memory の観測を入力に取らない（引数の型と static） | static |
| T-SC-9 | P-5 | `confirmAbsent`: 不在 → ABSENT。file・symlink・directory が名前にある → ENTRY_PRESENT。intent・owned・tmp → RECORD_PRESENT。directory の置き換え → DIRECTORY_REPLACED。外の path → NAME_INVALID。`removeOwned` の後の dir fsync の失敗 → RECOVERY_REQUIRED | 合成（test の一時 directory。production の directory は使わない） |
| T-SC-10 | P-5 | `confirmAbsent` は file を作らず・消さず・書かない（呼ぶ前後で directory の一覧と各 file の SHA-256 が同じ） | 合成 |
| T-SC-11 | P-5 | 再起動（`open` のし直し）の後も同じ結果 | 合成 |

### 8.2 Mutation（区分の見込み）

| ID | 変更 | 期待の検出 | 区分の見込み |
| --- | --- | --- | --- |
| M-SC-1 | 分類で journal の記録 0 の条件を外す | T-SC-7 | dynamic DETECTED |
| M-SC-2 | ledger の 0 bytes の条件を「replay の記録 0」に緩める（torn を NOT_STARTED にする） | T-SC-7 | dynamic DETECTED |
| M-SC-3 | UNKNOWN を NOT_STARTED より後に判定する | T-SC-7（優先の順序） | dynamic DETECTED |
| M-SC-4 | directory がないときに NOT_STARTED を返す | T-SC-7 | dynamic DETECTED |
| M-SC-5 | `#executionPermitted` の RV の分岐から journal の条件を外す | T-SC-4（static）。動的は T-SC-3 の方法次第 | static-only（OPEN） |
| M-SC-6 | S4 の append を preflight の後に移す | T-SC-5（static）、T-SC-6 | dynamic DETECTED の見込み |
| M-SC-7 | `confirmAbsent` で `lstat` の代わりに `stat` を使う（壊れた symlink を不在と見る） | T-SC-9（壊れた symlink） | dynamic DETECTED |
| M-SC-8 | `confirmAbsent` から `#dirUnchanged` を外す | T-SC-9 | dynamic DETECTED |
| M-SC-9 | `confirmAbsent` から intent・owned の確認を外す | T-SC-9 | dynamic DETECTED |
| M-SC-10 | Wrapper の `env -i` を外す | T-SC-1（環境の変数あり） | dynamic DETECTED（合成の範囲） |

- flag が const false の間に到達しない分岐の検出は static-only と書き、dynamic DETECTED に数えない。到達しない mutation を数に足さない。

## 9. Residual Risks

| 項目 | 区分 |
| --- | --- |
| Wrapper の差し替え、照合と `exec` の間の TOCTOU、実行中の同じ user の干渉 | 防げない / NOT_PROVEN（人間の受容が要る） |
| `/bin/sh` と Node.js の flag・環境の扱いの網羅 | NOT_PROVEN |
| macOS の fsync は drive の cache を flush しない（`F_FULLFSYNC` は Node.js にない） | NOT_PROVEN（`ownership-journal.ts` 20〜21 行の Limits） |
| ledger・journal・registry は別の file で、整合は atomic でない | NOT_PROVEN。不一致は UNKNOWN / RECOVERY_REQUIRED にする |
| Partial Initialization の回収は R3（anchor の作り直し）だけ。R2 は DEFER | OPEN |
| 署名の検証が registry の anchor を束縛することの本体の再読 | OPEN |
| crash の後に構成の file の名前（`configDir`、`vmName`）を durable に得る方法 | OPEN |
| `confirmAbsent` の判定の後の再作成（TOCTOU） | 防げない |
| 不変条件 J を production の object で動的に確かめる方法 | OPEN |
| TEST の driver の F-64B-17 | OPEN（直さない場合、TEST の空の ledger を NOT_STARTED の根拠にしない） |
| N-B7 / N-B8 / N-B9 | 未解決（HD-0017 の留保） |

## 10. HD-0018 の 13 項目への影響

HD-0018 は DRAFT のまま。下は Draft の文言の修正の**提案**で、`stage2b-wp6-4b2-production-authority-final-review.md` は変更していない。

| # | 項目 | 影響 |
| --- | --- | --- |
| 1 | HDR-02 案A / REAL_GATED_RV | 変更なし |
| 2 | HDR-03 | 変更なし |
| 3 | HDR-33-P | 変更なし |
| 4 | HDR-35 | 変更なし |
| 5 | WP6-5R | §4.4 の R3 が registry の root の作り直しを使う。`production_private_ledger_write` の範囲の確認（OPEN）に関係 |
| 6 | HDR-07 | Wrapper（P-1）が Node.js の binary の pin と同じ形で `limactl` の pin を照合できる（任意） |
| 7 | B2 Shared Module | **追加:** P-2（不変条件 J）を `async-process-transport.ts` の変更の一覧に加える |
| 8 | N-P1-12 | **修正:** (C) と L-1〜L-6 を「案 B（Wrapper と閉包の manifest）、L-2 は防御として数えない」に置き換える。受容の対象は §3.4 |
| 9 | W-4 | **追加:** production の driver の S4 の順序の表に write-ahead（P-3）を含める |
| 10 | checkVmCreationBinding | 変更なし |
| 11 | F-64B-16 | **修正:** (ii) を維持し、§4.3 の 4 分類と必要十分の条件を判断の対象にする。Partial Initialization は R3（人間の手順）、R2 は DEFER |
| 12 | F-64B-17 | **修正:** production の driver の write-ahead と不変条件 J を組で判断する。TEST の driver は OPEN |
| 13 | F-64B-14 | **修正:** 成功の判定を「`removeOwned()` が空 かつ `confirmAbsent` が ABSENT」にし、`publishedDigest` の条件を外す。crash の後の名前の取得は OPEN |

## 11. Final GO / NO-GO Recommendation

| 対象 | 推奨 |
| --- | --- |
| この Review | **GO**（独立監査へ） |
| HD-0018 | §10 の修正の提案を監査した後に、人間が項目ごとに判断。**DRAFT のまま** |
| HD-0019（Policy） | HD-0018 の後に人間が判断 |
| HD-0020（β1・β2 の実装） | **NO-GO** |
| HD-0021（有効化）、HD-0022（実行） | **NO-GO** |
| Production Authority / Production Execution | **NO-GO** |

- 未解決のまま HD-0018 に進むと判断に影響する OPEN: crash の後の構成の file の名前の取得（§5.3）、不変条件 J の動的な確認の方法、R3 の anchor の束縛の再確認、Wrapper の置き場所と Node.js の flag の集合。
