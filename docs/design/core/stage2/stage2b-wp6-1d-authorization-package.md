# Stage 2B WP6-1d 最終の Human 承認の package（設計だけ・未実装・未実行）

| 項目 | 値 |
|---|---|
| 基準の commit | `dea56aff4808f29b41f9011ddf466fca95fa226e`（local） |
| Human Decision | HD-0001（`Decision: ACTIVATE_STAGE2B_POLICY_R9`、`Execution-Authorized: NO`、`Final-Policy-SHA256: 24366323…bff701755`） |
| Policy の SHA-256 | `24366323ad6cbc0e47102ae1cd47e3c1dd281b47b93a8c4e433d5e3bff701755`（照合して一致） |
| 受けた review の決定 | HDR-36a: 4 つの constructor の token は**設計の方向としてだけ**承認。HDR-36b: Policy の承認は**未解決**。HDR-36c: B2 の open / factory の拒否の振る舞いを保つ。HDR-36d: `instanceof` の 7 か所は今は保ち、由来と evidence の限界を記録し続ける。HDR-36e: WP6-2 の前に WP6-1d を終える |
| 方法 | `prep-policy.json` と HD-0001 を読むこと、source を読むこと、文字列の検索。file を書く probe は行っていない |
| 変更 | この文書を追加しただけ。code、試験、Policy、pin は変えていない |

---

## 0. 結論

| 対象 | 推奨 | 一行の理由 |
|---|---|---|
| WP6-1d-A（`vm-config-writer.ts`） | **NO-GO（Human の承認待ち）**。承認があれば GO にできる | Policy の Allowed に constructor の強化を名指す項目はない。Denied の操作には触れない。Policy の解釈の負担は最も小さいが、この WP の明示の Human の承認（HDR-36f）が要る |
| WP6-1d-B（`run-registry.ts`、`private-ledger-store.ts`、`ownership-journal.ts`） | **NO-GO** | 同じく名指す Allowed がない。3 つは `production_private_ledger_write` の例外の path に入るが、その例外の allowed（`private_data_root_configuration`）と scope は「書き込み」の範囲を決めるもので、code の強化を許すとは書いていない。HDR-36b が未解決。B2 と共有する |
| N-P1-14 | constructor の強化は **A（直接の構築による部分的な書き込み）だけ**を閉じる。B（正規の open の後の拒否で残る書き込み）は残り、recovery の振る舞い（§3.3）が要る | §3 |

---

## 1. Policy の照合（Task 1）

### 1.1 Policy の全体の事実（`prep-policy.json`）

- `phase`: `core-runner-runtime-validation-one-vm`
- `productImplementationAuthorized`: `true`
- `implementationAuthorizationScope`: `CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM`
- `implementationAuthorizationBasis.approvalRecord`: `HD-0001`
- HD-0001: `Execution-Authorized: NO`

**`implementationAllowed` の中で関係しうる項目**（16 項目のうち）: `private_data_root_configuration`、`runtime_validation_entry_code`、`runtime_validation_gate_wiring`、`runtime_validation_unit_tests`、`test_tempdir_ledger_io`、`human_terminal_runtime_validation_one_vm`。

**constructor の強化、authority の強化、security の hardening を名指す Allowed の項目はない。** WP6-1a〜1c も、Policy の Allowed の項目ではなく、Human の明示の承認（その都度の指示）で行った。

### 1.2 file ごとの照合

**exception が path に当たる、ということだけで承認とはみなさない**（指示のとおり）。

#### `packages/runner-controller/src/vm-config-writer.ts`

| 観点 | 内容 |
|---|---|
| 関係する Allowed | 名指すものはない。近いもの: `human_terminal_runtime_validation_one_vm`（WP2 はこの範囲で、RV の run の一部として書いた）、`runtime_validation_unit_tests`（試験） |
| 関係する Denied | `production_vm_config_write`（この class が守る書き込み）。ほかに path が `packages/runner-controller/**` の Denied（`child_process_spawn` ほか）が当たるが、constructor の変更はどれの操作も行わない |
| exception と scope | `production_vm_config_write` の例外: `exceptionAllowed: ["human_terminal_runtime_validation_one_vm"]`、`paths: ["packages/runner-controller/**"]`、scope は「Only the RUNTIME_VALIDATION_1VM operation, started by a human in a macOS Terminal with a signed single-use Human Authorization …」。**実行の操作の範囲**であって、code の変更の範囲ではない |
| constructor だけの強化は承認されているか | **明示の承認はない。** Denied の操作を行わず、書き込みを狭める変更なので、Policy に反しない。ただし Policy が許すと書いているわけでもない |
| 別の Human の承認 | 要る（HDR-36f）。boundary の規則の変更は伴わない（§2.1）。試験の追加は `runtime_validation_unit_tests` |

#### `packages/runner-controller/src/run-registry.ts`

| 観点 | 内容 |
|---|---|
| 関係する Allowed | 名指すものはない。近いもの: `private_data_root_configuration`（`production_private_ledger_write` の例外の allowed） |
| 関係する Denied | `production_private_ledger_write`（この class が守る書き込み）。`production_ownership_journal_write`（`beginRun` が空の journal を作る）。`packages/runner-controller/**` の Denied（実行の操作）は触れない |
| exception と scope | `production_private_ledger_write` の例外: `exceptionAllowed: ["private_data_root_configuration"]`、`paths: ["packages/runner-controller/src/private-ledger-store.ts", "packages/runner-controller/src/run-registry.ts", "packages/runner-controller/src/ownership-journal.ts"]`、scope は「Only the run ledgers, the private run registry (consumed nonces and the durable clock high-water mark: explicit one-time CLOCK_INITIALIZED, forward-only clock records, the clock head file) and the ownership journals of RUNTIME_VALIDATION_1VM runs under the human-chosen private data root outside the repository and outside temporary and cloud-synchronized folders (owner-only 0700, no symlink, closed layout, H-04); append-only, never deleted or rewritten by the Runner. Kiro never reads it.」。**何を、どこに、どう書いてよいか**の範囲であって、既存の class の code の強化を許すとは書いていない |
| constructor だけの強化は承認されているか | **明示の承認はない（HDR-36b、未解決）** |
| 別の Human の承認 | 要る（HDR-36b、HDR-36g）。B2 と共有するので HDR-36c の確認も要る（B2 の 2 つの orchestrator が `PrivateRunRegistry.open` を使う。`execution-gate.ts` 104 行が `instanceof` で判断する） |

#### `packages/runner-controller/src/private-ledger-store.ts`

| 観点 | 内容 |
|---|---|
| 関係する Allowed | 同上（`private_data_root_configuration`） |
| 関係する Denied | `production_private_ledger_write` |
| exception と scope | 同上の例外（path に入る） |
| constructor だけの強化は承認されているか | **明示の承認はない（HDR-36b）** |
| 別の Human の承認 | 要る（HDR-36b、HDR-36g、HDR-36c）。`controller.ts` 51、64、75 行と `measured-evidence.ts` 106 行が `instanceof` で判断する。`check.test.mjs` 585 行が `PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED` の行を pin する（変えない） |

#### `packages/runner-controller/src/ownership-journal.ts`

| 観点 | 内容 |
|---|---|
| 関係する Allowed | 同上（`private_data_root_configuration`） |
| 関係する Denied | `production_private_ledger_write`（path に入る）、`production_ownership_journal_write`（この class が守る書き込み。例外の allowed は `human_terminal_runtime_validation_one_vm`、path は `packages/runner-controller/**`） |
| exception と scope | 上の二つの例外 |
| constructor だけの強化は承認されているか | **明示の承認はない（HDR-36b）** |
| 別の Human の承認 | 要る（HDR-36b、HDR-36g、HDR-36c）。B2 の durable ownership と HS-01 の gate（`os-process-binding.ts` 515 行）が使う |

### 1.3 Policy 適合の表

| file | 名指す Allowed | 当たる Denied | 例外の path に入るか | 例外の scope が code の強化を許すか | Policy に反するか | 明示の承認 | 実装の可否 |
|---|---|---|---|---|---|---|---|
| `vm-config-writer.ts` | なし | `production_vm_config_write` | 入る（`packages/runner-controller/**`） | 許すと書いていない（実行の範囲） | 反しない（書き込みを狭めるだけ） | **なし** | 承認待ち |
| `run-registry.ts` | なし | `production_private_ledger_write`、`production_ownership_journal_write` | 入る（名指しの path） | 許すと書いていない（書き込みの範囲） | 反しない見込み | **なし（HDR-36b 未解決）** | NO-GO |
| `private-ledger-store.ts` | なし | `production_private_ledger_write` | 入る（名指しの path） | 同上 | 反しない見込み | **なし（HDR-36b 未解決）** | NO-GO |
| `ownership-journal.ts` | なし | `production_private_ledger_write`、`production_ownership_journal_write` | 入る（名指しの path） | 同上 | 反しない見込み | **なし（HDR-36b 未解決）** | NO-GO |
| 試験の file（新規） | `runtime_validation_unit_tests`、`test_tempdir_ledger_io`（file を書く場合） | — | — | — | 反しない | 試験だけでは意味がない（code の変更と組） | code と同じ |
| `test/boundary.test.ts` | — | — | — | — | Verifier / 契約の変更（01-boundaries）。`task_a_verifier_or_contract_change` は Task A（verifier-core）の項目で、ここには当たらない | 別の review | B だけで必要 |

---

## 2. 段階に分けた実装の計画（Task 2。実装しない）

### 2.1 WP6-1d-A: `vm-config-writer.ts`

**source の変更（`src/vm-config-writer.ts` だけ）:**

| 位置 | 変更 |
|---|---|
| 210 行（`export class PrivateVmConfigWriter` の前） | `const CONSTRUCT = Symbol('private-vm-config-writer');` を加える（export しない、`Symbol.for` でない） |
| 223 行（constructor） | 引数の先頭に `construct: symbol` を加える。本文の最初の文を `if (construct !== CONSTRUCT) throw new Error('private_vm_config_writer_constructed_outside_open');` にする。ほかの代入は変えない |
| 287 行（`open` の中の `new`） | `new PrivateVmConfigWriter(CONSTRUCT, options.configDir, …)` にする。`checkDirectory`、`identityOf`、`reconcile()` の順序は変えない |

ほかは変えない: `PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED`（`check.test.mjs` 586 行、`boundary.test.ts` 922 行が pin する行）、`checkDirectory`、例外の rule、export。

**試験の変更:**

| file | 変更 |
|---|---|
| `test/stage2b-constructor-closure.test.ts`（新規） | writer の部分だけ（DT1〜DT5 の writer の行）。存在しない架空の path を使い、method を呼ばず、file を書かない。`WRITING_TESTS` には入れない（boundary の変更なし） |
| 既存の file | 変えない。正規の open（DT9）と本番の dir の拒否（DT10）は、既存の `vm-config-writer.test.ts` と `stage2b-config-writer.test.ts`（`production_config_write_not_authorized`）で確かめる |

**import と export:** 新しい import はない。export も増えない（`CONSTRUCT` は export しない）。`vm-config-writer.ts` は `ISOLATED_MODULES` のままで、importer は factory だけ（変わらない）。

### 2.2 WP6-1d-B: `run-registry.ts`、`private-ledger-store.ts`、`ownership-journal.ts`

**source の変更:**

| file | 位置 | 変更 |
|---|---|---|
| `src/run-registry.ts` | 308 行の前 | `const CONSTRUCT = Symbol('private-run-registry');` |
| | 316 行（constructor） | `(construct: symbol, root: string, repositoryRoot: string, lockToken: string)`。最初の文で `if (construct !== CONSTRUCT) throw new Error('private_run_registry_constructed_outside_open');`。`this.#token = lockToken`（lock の token の意味は変えない。名前だけ分ける） |
| | 338 行（`open` の中） | `new PrivateRunRegistry(CONSTRUCT, options.root, options.repositoryRoot, token)`。lock の `O_EXCL` の作成、random の token、replay、修復の順序は変えない |
| `src/private-ledger-store.ts` | 100 行の前 | `const CONSTRUCT = Symbol('private-ledger-store');` |
| | 108 行（constructor） | `(construct: symbol, dir: string, maxBytes: number, lockToken: string)`。最初の文で `if (construct !== CONSTRUCT) throw new Error('private_ledger_store_constructed_outside_open');` |
| | 136 行（`open` の中） | `new PrivateLedgerStore(CONSTRUCT, dir, maxBytes, token)`。`checkPrivateDirectory`、既存の file の検査、lock の順序は変えない |
| `src/ownership-journal.ts` | 176 行の前 | `const CONSTRUCT = Symbol('durable-ownership-journal');` |
| | 190 行（constructor） | `(construct: symbol, file, runId, fd, st, replay, fault)`。最初の文で `if (construct !== CONSTRUCT) throw new Error('durable_ownership_journal_constructed_outside_open');`。検査は fd を field に入れる前なので、偽の構築に渡された fd は呼び出し側のもののまま |
| | 217 行（`open` の中） | `new DurableOwnershipJournal(CONSTRUCT, file, options.runId, fd, st, replay, options.fault)` |

変えないもの: `PrivateRunRegistry.open`、`PrivateLedgerStore.open`、`openPrivateLedgerStore`、`DurableOwnershipJournal.open`、`breakStaleRegistryLock`、`breakStaleLedgerLock` の本文。`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`（`check.test.mjs` 585 行）。`instanceof` の 7 か所（HDR-36d）。index。

**試験の変更:**

| file | 変更 |
|---|---|
| `test/stage2b-constructor-closure.test.ts` | registry、ledger、journal の部分を加える（DT1〜DT8、DT12 の非書き込みの部分） |
| 書き込みの試験（DT11、DT12 の fd の部分） | 既存の試験で足りる部分は既存のまま（`registry_locked`: `run-registry.test.ts` ほか、`ledger_locked`: `private-ledger-store.test.ts`）。fd の持ち主の試験（DT12）は OS の一時 directory に file を作るので、新しい試験の file を `WRITING_TESTS` に加える（`boundary.test.ts` の変更。別の review） |
| `controller.ts` の `instanceof`（DM12 の検出） | `ledger_store_not_private` は permit の検査の後にしか届かず、本番の permit は出ないので、振る舞いの試験がない（`grep` で確認。どの試験にも出てこない）。静的な検査（3 か所の行が残っていること）を新しい試験の file に入れる |

**import と export:** 新しい import はない。export も増えない。

---

## 3. N-P1-14 の分析（Task 3。file を書く probe は行っていない）

### 3.1 `beginRun` の順序（`run-registry.ts` 586〜623 行）

1. `#assertHeld()`。runId と nonce の形。session に未閉の run がないこと。`audit()` が空。runId と nonce が未使用。
2. **registry に追記**（`RUN_REGISTERED`、または reading がある場合は `RUN_REGISTERED_AT` と clock head）。nonce はここで消費される。
3. `this.#active = runId`。
4. `runs/<runId>/` を `mkdir`（0700）と `chmod`。
5. 空の `run-ledger.jsonl` と空の ownership journal を `O_EXCL` で作り、fsync。directory を fsync。
6. `openJournal`（`DurableOwnershipJournal.open`）。
7. `openPrivateLedgerStore`（`checkPrivateDirectory`、既存の file の検査、lock の `O_EXCL`）。
8. handle を返す。

段 2〜5 は書き込みで、段 6、7 は失敗しうる検査を含む。段 6 以降で例外が出ると、段 2〜5 の書き込みは残り、handle は返らない。

### 3.2 A と B の区別

| | A: 直接の構築による | B: 正規の open の後の拒否による |
|---|---|---|
| 前提 | `new PrivateRunRegistry(root, repo, token)` で、`checkRoot` を通らない instance を作る。呼び出し側が自分の token で lock の file を書いておく | `PrivateRunRegistry.open` を通った instance（root は `checkRoot` を通っている。今は test root だけ） |
| 段 7 で失敗する理由 | root が test root でないので、`checkPrivateDirectory` が `production_private_ledger_write_not_authorized` を返す | **authority の理由では失敗しない。** `checkRoot` の test root の規則（`<tmp>/phantom-rc-private-root-*`）と `checkPrivateDirectory` の規則（`<tmp>/phantom-rc-private-root-*/runs/<RUN_DIR_NAME>`）は同じ接頭辞を使い、`RUN_ID` と `RUN_DIR_NAME` は同じ正規表現（`/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/`）なので一致する。失敗しうるのは、I/O の失敗（容量、fsync）、段 4〜7 の間の競合（他の process が lock や directory を作る、file を置き換える）、journal の file の置き換え |
| 残る書き込み | 権限のない directory の registry への追記、`runs/<id>/`、空の ledger と journal | 権限のある root の中の、同じ書き込み（write-ahead の設計どおり） |
| 性質 | **authority の迂回**（P1） | **原子性と recovery の問題**（P2。fail closed: 次の `audit()` が拒否する） |
| constructor の強化で閉じるか | **閉じる**（WP6-1d-B） | **閉じない** |
| 将来の影響 | — | WP6-5R で本番の root の RV の経路ができると、段 7 の検査が新しい理由（RV の束縛の不一致など）で失敗しうる。そのときも同じ順序の問題が出る |

### 3.3 B に要る recovery の振る舞い

| 状態（段 7 までのどこで止まったか） | 同じ session で | 次の session の `audit()` | recovery の道 |
|---|---|---|---|
| 段 2 の後、段 4 の前 | `#active` は runId。同じ session では `beginRun` も `closeRun` もできない（handle がない） | `registered_run_directory_missing` | API の recovery はない（`openRunForRecovery` は journal を開けない）。**Human の recovery の判断**（HDR-16）。Runner は消さない |
| 段 4 の後、段 5 の途中 | 同上 | `ownership_journal_missing` または `run_ledger_missing` | 同上 |
| 段 5 の後、段 6 または 7 で失敗 | 同上 | `run_not_closed`（ledger が空で、閉じていない） | `openRunForRecovery` → `recordRecovery`。ledger が空なら `cleaned` / `NO_LEDGER_RECORDS` で `RUN_RECOVERED`（既存の API）。ledger の lock が残っていれば `stale_run_ledger_lock` → operator の `breakStaleLedgerLock` の後 |

**要る振る舞い（WP6-2 と WP6-R の設計に入れる）:**
1. `beginRun` が例外を投げたら、呼び出し側は「registry に登録したが開けなかった」と扱う。同じ nonce で再試行しない（nonce は消費済みで、replay は拒否される）。今の `authorizeRuntimeValidationCore` は例外を `consumption_failed` にする（`runtime-validation-authorization.ts` 163 行）。
2. その session の registry を閉じる（lock を外す）。同じ session で別の run を始めない。
3. recovery は Human が起動する別の入口だけで行う（HDR-16）。空の ledger の run は既存の `recordRecovery` で閉じられる。directory か journal が欠けた run は Human の判断にする。
4. recovery が終わるまで、readiness の `nonce_registry` は NO-GO のまま（`audit()` が空でない）。

**加えて検討してよい改善（WP6-1d の範囲外。Human の決定 HDR-36h）:** 段 2 の前に、段 7 と同じ path の規則（authority の判断だけ）を先に確かめる。authority の理由での B を減らせるが、I/O の失敗と競合による B は残る。`run-registry.ts` の `beginRun` の振る舞いの変更で、B2 と共有するので、別の WP にする。

---

## 4. 受け入れの基準（Task 4）

| 基準 | WP6-1d-A | WP6-1d-B |
|---|---|---|
| 直接の実行時の構築を拒否 | writer の DT1〜DT4 | registry、ledger、journal の DT1〜DT4 |
| 正規の factory の構築を保つ | `PrivateVmConfigWriter.open` を使う既存の試験（2 file）が pass | `open` を使う既存の試験（registry 14 file、ledger 3、journal 4）が pass |
| 既存の root の検査を保つ | `checkDirectory` の本文が同じ。`production_config_write_not_authorized` の既存の試験が pass | `checkRoot`、`checkPrivateDirectory` の本文が同じ。`production_private_ledger_write_not_authorized` の既存の試験（4 file）が pass |
| lock の所有を保つ | — | lock の token は `open` の random のまま。`registry_locked`、`ledger_locked` の既存の試験が pass。DM9 が検出される |
| 新しい本番の authority がない | export、発行の関数、定数が増えない | 同じ |
| B2 の拒否が変わらない | B2 は writer を使わない。pin した 2 試験が pass | `execution-orchestrator`、`async-orchestrator`、`execution-gate`、`durable-ownership`、`os-process-binding` の試験と pin した 2 試験が pass。`registry_not_held`、`journal_not_issued_durable_journal` の既存の試験が pass |
| Policy と pin の hash が不変 | 前後で比べる | 前後で比べる |
| 非実行の回帰の試験が pass | typecheck、`npm test`、`check.mjs`、`check.test.mjs`、b2-entry、b1、`git diff --check` | 同じ |
| DT と DM の対応 | §6 の表の A の列 | §6 の表の B の列 |
| 新しい import の循環と export がない | import graph を前後で計算して比べる（循環は既存の entry ↔ acceptance だけ。package の entry から届く module は 45）。index の export の数（224）が不変 | 同じ |
| mutation の後の復元 | src の hash を前後で比べる | 同じ |

---

## 5. 必要な Human の決定（Task 5）

| ID | 決定 | 対象 |
|---|---|---|
| HDR-36f（新規） | WP6-1d-A（`vm-config-writer.ts` の constructor だけの強化と、その試験）の実装を承認するか | A |
| HDR-36b（未解決のまま） | `run-registry.ts`、`private-ledger-store.ts`、`ownership-journal.ts` の constructor の強化を、Policy のどの項目の下で行うか。(i) `production_private_ledger_write` の例外（allowed `private_data_root_configuration`）の範囲と解釈する、(ii) Policy の改訂（例えば「authority hardening of existing classes」の Allowed）を行う、(iii) Policy は変えず、Human の明示の承認だけで行う（WP6-1a〜1c と同じ扱い） | B |
| HDR-36g（新規） | HDR-36b の決定の後、WP6-1d-B の実装を承認するか | B |
| HDR-36c（確認） | B2 と共有する 3 つの class の constructor だけの変更で、`open` の本文と拒否の rule を変えないことを、「B2 の open / factory の拒否の振る舞いを保つ」の範囲と認めるか | B |
| HDR-36h（新規） | N-P1-14 の B を減らす `beginRun` の事前の path の検査を、別の WP で検討するか | WP6-1d の外 |
| boundary の review | WP6-1d-B の `WRITING_TESTS` の一行の追加を、Verifier / 契約の変更として別に review する | B |

---

## 6. 試験と mutation の表

| ID | 内容 | A | B |
|---|---|---|---|
| DT1 | 直接の `new`（token なし、古い引数の順、引数なし） | writer | registry、ledger、journal |
| DT2 | 偽の token（同じ説明文の `Symbol`、`Symbol.for`、`undefined`、`null`、文字列、object） | writer | 3 class |
| DT3 | `Reflect.construct`（別の `new.target` を含む） | writer | 3 class |
| DT4 | subclass の `super` | writer | 3 class |
| DT5 | symbol の値を持つ key がない。token の宣言は 1 つ、export なし、`Symbol.for` なし。検査は最初の文。`new <Class>(CONSTRUCT,` は 1 か所 | writer | 3 class |
| DT6 | registry の `Object.create` と Proxy: `isHeld()` は false、readiness と execution-gate は拒否 | — | ○ |
| DT7 | ledger store の `Object.create` と Proxy: `durable_private_ledger` が missing | — | ○ |
| DT8 | journal の `Object.create` と Proxy: `journal_not_issued_durable_journal` | — | ○ |
| DT9 | 正規の `open` は今と同じに動く | 既存の writer の試験 | 既存の registry、ledger、journal の試験 |
| DT10 | 本番の root / dir の拒否 | 既存の `production_config_write_not_authorized` | 既存の `production_private_ledger_write_not_authorized` |
| DT11 | 二つ目の `open` は lock で拒否 | — | 既存の `registry_locked`、`ledger_locked` |
| DT12 | journal の fd の持ち主（偽の構築に渡した fd は呼び出し側が閉じられる） | — | ○（OS の一時 directory。`WRITING_TESTS`） |
| DT13 | B2 と pin した試験の回帰 | ○ | ○ |
| DM1 | registry の token の検査を消す | — | ○ |
| DM2 | ledger の token の検査を消す | — | ○ |
| DM3 | journal の token の検査を消す | — | ○ |
| DM4 | writer の token の検査を消す | ○ | — |
| DM5 | registry の検査を説明文の比較に弱める | — | ○ |
| DM6 | ledger の token を `Symbol.for` にする | — | ○ |
| DM7 | journal の検査を fd の代入の後に移す | — | ○ |
| DM8 | writer の token を export する | ○ | — |
| DM9 | registry の構築の token と lock の token を同じ引数にする | — | ○ |
| DM10 | `PrivateRunRegistry.open` の `checkRoot` を外す | — | ○（既存の試験で検出） |
| DM11 | writer の `open` で `reconcile` を構築の前に移す | ○（既存の試験で検出） | — |
| DM12 | `controller.ts` の `instanceof` を外す | — | ○（静的な検査で検出。振る舞いでは届かない） |

A に加える mutation（提案）: DM4b writer の検査を `undefined` も通すように弱める（DT2 で検出）。

---

## 7. 残る所見

| ID | 重さ | 内容 |
|---|---|---|
| N-P1-11（writer） | P1 | WP6-1d-A で閉じる予定（承認待ち） |
| N-P1-11（registry、ledger、journal） | P1 | WP6-1d-B で閉じる予定（HDR-36b 未解決） |
| N-P1-14 A | P1 | WP6-1d-B で閉じる |
| N-P1-14 B（再分類） | P2 | 正規の open の後の、権限のある root の中の原子性の問題。fail closed。§3.3 の recovery。HDR-36h |
| N-P2-5（新規） | P2 | `controller.ts` の `ledger_store_not_private` の分岐は、どの試験も振る舞いで確かめていない（permit の後にしか届かない）。DM12 は静的な検査で検出する |
| N-P2-4 | P2 | 本番の root の由来の印がない（readiness の `nonce_registry`、measured-evidence の `durable_private_ledger`）。HDR-36d のとおり WP6-5R で扱う |
| HDR-31 | P0（実行） | registry の置き場所と closed layout の矛盾 |
| 実行に対する P0 | P0 | 鍵が空、HD-0001、HDR-18 ほか |

---

## 8. 推奨

| 段階 | 推奨 | GO にする条件 |
|---|---|---|
| WP6-1d-A | **NO-GO（承認待ち）** | HDR-36f の承認。§4 の A の列の基準 |
| WP6-1d-B | **NO-GO** | HDR-36b の決定、HDR-36g の承認、HDR-36c の確認、boundary の `WRITING_TESTS` の別の review。§4 の B の列の基準 |
| WP6-2 | 始めない（HDR-36e: WP6-1d の後） | — |
| 実行 | NO-GO | — |

この作業は文書だけで終える。code は変えていない。WP6-1d-A、WP6-1d-B、WP6-2 は、Human の許可なしに始めない。
