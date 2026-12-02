# Stage 2B WP6-1c constructor の authority の訂正（報告。実行なし）

| 項目 | 値 |
|---|---|
| 基準の commit | `3f075ad5aeb1245364133c171428d8f4b50602f4`（WP6-2 の設計。独立の review 済みの WP6-1b の基準 `7462f69` を祖先に含むことを確認） |
| 実装の commit | `c197839e3b675ac4df0d5da01f42883f28a7994f` |
| branch | `feat/task-b-b2-entry-closure`（push、merge、PR なし） |
| Human Decision | HD-0001（`Execution-Authorized: NO`） |
| 範囲 | N-P1-11 のうち、2 つの transport の class の constructor だけ。WP6-2 は実装していない |
| Policy の SHA-256 | `24366323…bff701755`（前後で一致） |
| pin した試験 | `7183ddaf…a6a1c3`、`0bb18d1a…97a7a88`（前後で一致。変更なし） |
| 本番の定数 | `REAL_EXECUTION_ENABLED`、`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED`、`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`、`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED`、`CANDIDATE_OPERATIONS_ENABLED`、`EVIDENCE_WRITER_AVAILABLE`、`AGENT_EXECUTION_ENABLED` は false、`TRUSTED_OPERATION_KEYS` と `TRUSTED_HUMAN_AUTHORIZATION_KEYS` は空（前後の宣言の行が一致） |

## 1. 欠陥の確認（Task 1）

合成の値だけで確かめた。`run` は呼ばず、OS の操作もしていない。

| 構築（基準 `3f075ad`） | 結果 |
|---|---|
| `new AsyncRealLimaTransport(adapter, {}, { decision: 'AUTHORIZED' }, 'REAL_GATED')` | 作れた。`transportAuthorityOf` = `REAL_GATED`、`backendTransportRule` = `real_transport_not_authorized`、`adapterApproved` = false、`isExecutionDecisionAuthorized(decision)` = false、`REAL_EXECUTION_ENABLED` = false |
| `new RealLimaTransport(adapter, {}, 'REAL_WITH_TEST_ADAPTER')` | 作れた。`transportAuthorityOf` = `REAL_WITH_TEST_ADAPTER`、backend の判断 = 受け入れ |
| adapter の呼び出し | 0 回 |

**三つの性質の違い:**

| 性質 | 決めるもの | 直接の構築で得られたか |
|---|---|---|
| `REAL_GATED` の分類を持つこと | instance の private field `#authority` | 得られた（欠陥） |
| 実行の認可を持つこと | `#executionPermitted`。`REAL_GATED` では `REAL_EXECUTION_ENABLED`、発行済みの AUTHORIZED の decision、承認済みの adapter の三つが全部要る。`REAL_WITH_TEST_ADAPTER` では登録済みの test の adapter が要る | 得られなかった（定数は false、decision は偽、承認済みの adapter の集合は空） |
| OS の操作に成功すること | 承認済みの adapter が隔離した OS の primitive を使うこと | できなかった（承認済みの adapter も primitive もない。primitive の module は src から import されない） |

詳しくは追補（`stage2b-wp6-1a-correction-addendum.md` §3）に書いた。

## 2. source の変更（Task 2）

| file | 変更 |
|---|---|
| `src/async-process-transport.ts` | `const CONSTRUCT = Symbol('async-real-lima-transport')` を class の前に置く（export しない）。constructor の最初の引数を `token: symbol` にし、最初の文で `if (token !== CONSTRUCT) throw new Error('async_real_lima_transport_constructed_outside_factory');`。`fromExecutionDecision` と `withTestAdapter` は `new AsyncRealLimaTransport(CONSTRUCT, …)`。両 factory の検査の行は変えていない |
| `src/process-transport.ts` | `const CONSTRUCT = Symbol('real-lima-transport')`。同じ形の検査（`real_lima_transport_constructed_outside_factory`）。`withTestAdapter` だけが token を渡す。`fromExecutionDecision` は今と同じく `sync_transport_retired` を投げる |
| `test/stage2b-authority-closure.test.ts` | T1 / T18 の訂正（直接の構築を試す）、T20〜T23 の追加 |

ほかの file は変えていない（`git diff --stat`: 3 file、130 行の追加、7 行の削除）。新しい authority の発行者、実行の経路、export はない。

## 3. 構築の token の設計

| 要件 | 満たし方 |
|---|---|
| token なしの `new` は authority の代入の前に失敗する | 検査は constructor の本文の最初の文（T21 で静的に確かめる） |
| review 済みの factory だけが token を持つ | token は module の中の `const`。`new <Class>(CONSTRUCT,` は async が 2 か所、sync が 1 か所（T21） |
| 呼び出し側は token を渡せず、導けない | `Symbol(…)` は同じ説明文でも別の値（T20 で試した）。`Symbol.for` を使わない（T21）。class、prototype、instance に symbol の値を持つ key がない（T21） |
| 引数の順 | token を最初にした。古い順（adapter が最初）の呼び出しは token の検査で失敗する（T20） |
| `fromExecutionDecision` の検査 | 同じ行のまま。token を渡すのは検査の後 |
| `withTestAdapter` の検査 | 同じ行のまま |
| `REAL_GATED` に届かない | `fromExecutionDecision` だけが `REAL_GATED` を渡し、その guard は定数が false の間は必ず失敗する（T22） |

**残る限界:** class の field の初期化は constructor の本文より前に行われる。そのため、例外になった instance にも内部では空の private field ができる。ただし `new` が例外で終わるので、その instance に届く参照はない。subclass の `super` が例外を投げても、`this` は使えない（T20 で subclass を試した）。

## 4. 実行時の拒否の試験の結果

| 試験 | 入力 | 結果 |
|---|---|---|
| T1 / T18（訂正） | 直接の構築 35 通り | すべて例外 |
| T20 | 9 種の token（なし、`null`、同じ説明文の偽の Symbol 2 種、`Symbol.for` 2 種、`Symbol()`、文字列、object）× 3（async の `REAL_GATED`、async の `REAL_WITH_TEST_ADAPTER`、sync）、古い引数の順 2、引数なし 2、`Reflect.construct` 2、subclass 2。登録済みの test の adapter を使う | 35 通りすべて例外。値は返らない。adapter の呼び出しは 0 |
| T21 | class、prototype、正規の instance の own key と symbol | symbol なし。token の宣言は 1 つで export されない。検査が最初の文 |
| T22 | `withTestAdapter`（登録済み、未登録）、`fromExecutionDecision`（2 つの adapter × 2 つの decision）、同期の本番の構築 | 登録済みだけ成功。本番は `real_transport_not_authorized` と `sync_transport_retired`。adapter の呼び出しは 0 |
| T23 | backend（async と sync）に look-alike の 10 種（copy、Proxy、`Object.create`、prototype を偽る Proxy ほか） | すべて `transport_not_authorized`。正規の test の instance は受け入れる。adapter の呼び出しは 0 |

**試験の全体（環境: macOS、zsh、Node.js v26.8.1。`limactl` は PATH にない）:**

| command | 基準（`3f075ad`） | 後（`c197839`） |
|---|---|---|
| `npm run typecheck` | 0 | 0 |
| `npm test` | 0（node 984、Studio vitest 371、candidate-generator 55） | 0（node **988**、371、55。増えた 4 は T20〜T23） |
| `node tools/prep/check.mjs` | 0（95 checks） | 0（同じ） |
| `node --test tools/prep/check.test.mjs`（pin の hash の検査を含む） | 0（136） | 0（136） |
| `node --test tools/b2-entry/test/` | 0（155） | 0（155） |
| `npm run test:b1` | 0（107 pass、2 skip） | 0（同じ） |
| pin した 2 試験の単独の実行 | — | 0（9 / 9） |
| `git diff --check` | — | 0 |

B1 の skip 2 件は前と同じ（試験の表示: socket listening is not permitted here (Kiro Sandbox); runs in CI）。

## 5. mutation の結果

対象の試験: `stage2b-authority-closure`、`boundary`、`measured-evidence`、`async-orchestrator`、`public-api-closure`、`process-transport`、`async-process-supervisor`。一つずつ入れ、`/tmp` の src の控えから戻した。戻した後の src のすべての `.ts` の SHA-256 は、mutation の前と一致した。

| ID | mutation | 結果 | 検出した試験（一部） |
|---|---|---|---|
| C1 | async の token の検査を消す | 検出 | T1 / T18、T20、T21 |
| C2 | sync の token の検査を消す | 検出 | T1 / T18、T20、T21 |
| C3 | async の検査を Symbol の説明文の比較に弱める | 検出 | T1 / T18、T20、T21 |
| C4 | async の検査を最初の代入の後に移す | 検出 | T21 |
| C5 | async の token を export する | 検出 | T21 |
| C6 | async の token を `Symbol.for` にする | 検出 | T1 / T18、T20、T21 |
| C7 | sync の検査が `undefined` の token を通す | 検出 | T1 / T18、T20、T21 |
| C8 | async の token を static の field に出す | 検出 | T21 |
| C9 | `fromExecutionDecision` の guard を消す | 検出 | WP2 の retired の試験、T5 / T17、T22 |
| C10 | sync の `withTestAdapter` の登録の検査を消す | 検出 | B2 readiness の試験、T22 |
| C11 | sync の検査を「symbol なら通す」に弱める | 検出 | T1 / T18、T20、T21 |

11 件すべて検出した。C9 で `REAL_GATED` の instance が factory から作れる状態になっても、試験は `run` を呼ばない。そのため adapter は呼ばれていない。

## 6. HDR-36: 残りの 4 つの class の評価（読み取りだけ。変更していない）

4 つとも constructor は TS の `private` だけで、実行時に `new` で呼べる。

| class | constructor の引数 | 迂回できる検査（`open` にあり、constructor にない） | 守られる操作 | method は authority を再検査するか | 偽の instance を受け入れる場所 |
|---|---|---|---|---|---|
| `PrivateRunRegistry`（`run-registry.ts` 316 行） | root、repositoryRoot、token（lock の token。呼び出し側が選べる） | `checkRoot`（絶対 path、所有者、0700、symlink、repository との重なり、**test root だけ／`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`**）、lock の `O_EXCL` の取得、replay と途切れた行の修復、clock head の同期、`runs/` の確認 | `beginRun`（nonce の消費と clock の記録）、`closeRun`、`initializeClock`、`observeClock`、`recordRecovery` | 一部。`#assertHeld` は lock の file の中身と自分の token を比べる。呼び出し側が自分の token で lock の file を書けば通る。root の検査は二度と行わない | `runtime-validation-readiness.ts` 200 行（`instanceof` と `isHeld`）、`execution-gate.ts` 104 行（`instanceof`） |
| `PrivateLedgerStore`（`private-ledger-store.ts` 108 行） | dir、maxBytes、token | `checkPrivateDirectory`（所有者、0700、symlink、repository との重なり、**test の dir だけ／`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`**）、既存の file の検査、lock の `O_EXCL` | ledger の追記と読み取り | lock の token の比較だけ（registry と同じ形） | `controller.ts` 51、64、75 行（本番の入口の `ledger_store_not_private` の判断）、`measured-evidence.ts` 106 行（`durable_private_ledger`）。どれも `instanceof` |
| `DurableOwnershipJournal`（`ownership-journal.ts` 190 行） | file、runId、fd、stat、replay、fault | `readOwnershipJournalFile` の安全の検査、replay、開く間の変化の検出 | ownership の事実の durable な追記、read-back | read-back は fd と file の identity を比べる（呼び出し側が自分で開いた fd を渡せば一致する） | `os-process-binding.ts` 515 行（HS-01 の intent の capability。`instanceof`） |
| `PrivateVmConfigWriter`（`vm-config-writer.ts` 223 行） | dir、repositoryRoot、identity、fault、observeBirth、runtimeValidationConfigs | directory の検査、**test の dir だけ／`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED`**、reconcile | 構成の file の公開（O_EXCL、hard link） | file ごとの identity の検査はあるが、directory の authority は再検査しない | 隔離 module。src の importer は factory だけ（factory は `open` を使う） |

**影響の大きさ:**
- 4 つとも、同じ process の code が `new` を呼べば、`PRODUCTION_*_AUTHORIZED` の定数による「test の dir だけ」の制限を通らずに、利用者の持つ任意の directory に追記や公開ができる。`production_private_ledger_write` と `production_vm_config_write` の Denied の、実行時の保証の穴である（静的な boundary の規則と、package の公開 API に構築の手段がないことが、今の防御）。
- `PrivateRunRegistry` と `PrivateLedgerStore` は package の entry から export されている。TS の型では `new` を拒否するが、JS からや型の cast では呼べる。
- 本番の実行は、ほかの定数（`REAL_EXECUTION_ENABLED` ほか）と承認済みの adapter がないことで、今も起きない。

**必要な変更（提案。実装しない）:** 各 class に module の中の `CONSTRUCT` の token を入れ、`open`（と既存の内部の構築）だけが渡す。constructor の最初の文で検査する。

| class | file | Policy | pin した試験 | B2 の共有の gate |
|---|---|---|---|---|
| `PrivateRunRegistry` | `run-registry.ts`（`production_private_ledger_write` の例外の path） | 例外の範囲（「the private run registry」）の code の変更。`open` の振る舞いは変えない | `stage2b-refusal-boundary.test.ts` と `stage2b-entry-admission.test.ts` は `PrivateRunRegistry.open` を使うだけで、constructor に触れない（変更不要の見込み。実装の WP で hash を確かめる） | `PrivateRunRegistry.open` は B2 と共有。振る舞いを変えない形なら B2 の拒否は同じ |
| `PrivateLedgerStore` | `private-ledger-store.ts`（同じ例外の path） | 同上 | 同上 | `controller.ts` の本番の入口の判断に関わる。`open` の振る舞いは変えない |
| `DurableOwnershipJournal` | `ownership-journal.ts`（同じ例外の path） | 同上 | 影響なしの見込み | HS-01 の gate に関わる |
| `PrivateVmConfigWriter` | `vm-config-writer.ts`（隔離 module） | `production_vm_config_write` の範囲。`ISOLATED_MODULES` の規則（boundary）は import の規則なので変わらない | 影響なしの見込み | B2 の capability factory は使わない |

**HDR-36 の決定の項目（別に記録する。この作業では決めない）:**

| ID | 決定 |
|---|---|
| HDR-36a | 4 つの class に構築の token を入れることを承認するか |
| HDR-36b | `run-registry.ts`、`private-ledger-store.ts`、`ownership-journal.ts` の変更を、`production_private_ledger_write` の例外の path の中の code の変更として扱ってよいか |
| HDR-36c | `PrivateRunRegistry.open` と `PrivateLedgerStore.open`（B2 と共有）に触れずに constructor だけを変えることを、「B2 の共有の gate を変えない」の範囲と認めるか |
| HDR-36d | `instanceof` で判断している 7 か所（readiness、execution-gate、controller の 3 か所、measured-evidence、os-process-binding）を、構築の token の後もそのままにするか、brand の検査に変えるか |
| HDR-36e | 順序: WP6-2 の前に行うか、後に行うか（WP6-2 の lease は `PrivateRunRegistry` を sensor としてだけ使い、authority の根にしない設計なので、どちらでも成り立つ） |

## 7. 残る所見

| ID | 重さ | 内容 |
|---|---|---|
| N-P1-11（2 つの transport） | **解消** | WP6-1c で直した。試験と mutation で確認 |
| N-P1-11（残りの 4 つの class） | P1 | §6。HDR-36 |
| N-P1-12、N-P1-13 | P1 | WP6-2 の設計のまま（lease の発行の由来、grant の `notAfterEpochMs`） |
| N-P1-4〜N-P1-9 | P1 | r4 §3.3 のまま |
| HDR-31 | P0（実行） | registry の置き場所と closed layout の矛盾 |
| 実行に対する P0 | P0 | 鍵が空、HD-0001、HDR-18 ほか |
| N-P2-1（5c の延期） | P2 | WP6-1a の L1 のまま |
| N-P2-2 | P2 | 引数なしの `createNodeProcessPrimitive()`（HDR-32） |
| P2-1c-1（新規） | P2 | 例外になった constructor の中で、空の private field が作られる（§3）。参照は外に出ない |
| WP6-1c で入った P0 / P1 の後退 | — | なし |

## 8. 推奨

- **WP6-1c: GO（独立の review の後に閉じる）。** 範囲は 2 つの transport の constructor と試験だけ。全部の試験と 11 件の mutation が通り、Policy、pin、本番の定数、B2 の gate は不変。WP6-1a の誤った主張は追補で訂正した（元の報告の本文は残し、冒頭に参照を一行加えた）。
- **残りの 4 つの class（HDR-36）: 実装は NO-GO（未承認）。** 先に HDR-36a〜e を決める。
- **WP6-2: 始めていない。** HDR-33 と HDR-36e の後に判断する。
- **実行: NO-GO。**
