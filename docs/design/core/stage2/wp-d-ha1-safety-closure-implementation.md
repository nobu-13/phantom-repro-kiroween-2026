# WP-D HA-1 P1/P2 Final Safety Closure 実装記録（HD-0033、コードのみ）

- Baseline: `3cc1f0d6718570927d49d0641297615c8ef62188`（branch `review/stage2b-wp6-4b1`）
- Scope: `WP_D_P1_P2_SAFETY_CLOSURE_CODE_ONLY`、executionPermission NOT_GRANTED
- 実行したものはない。VM・Guest・Lima・Network・実 OS Harness・Push はすべて NOT_RUN。結果はすべて Fake と VirtualWorld の上の試験で、本番の成功を意味しない。
- 状態: HD-0033-A1（停止後の追加承認）で B2 Entry の移行試験を修正した後、HD-0033 の変更と合わせてローカル commit した（§7）。

## 1. Policy 移行

| 項目 | 内容 |
| --- | --- |
| phase | `wp-d-p1-p2-safety-closure-code-only` |
| basis | `wpDP1P2SafetyClosureBaselineCommit` 3cc1f0d…、human、2026-11-18、HD-0033 |
| Allowed | 13 件 |
| Denied | 既存 138 件を順序どおり維持し、2 件を追加（`ownership_journal_format_or_rule_change`、`private_ledger_store_change_outside_write_seal`）。計 140 件 |
| 例外 | 3 件。`runner_controller_integration`（5 パス）、`reference_probe_production_transport_factory`（async-process-transport.ts）、`gate_permit_or_controller_change`（reference-probe-orchestrator.ts）。どれも「コードのみ、本番では常に REFUSED」 |
| 凍結 | HD-0032（+A1）の Policy を実バイトのまま `tools/prep/fixtures/reference-probe-c6-final-hardening-code-only-prep-policy.json` に保存（SHA-256 `bb4278cd…f933`、HEAD の blob と一致）。retired として記録 |
| 新 Policy | SHA-256 `b4822879…f6c6` |

## 2. P1：Ledger と Journal の封印

- `PrivateLedgerStore.sealWrites(reason)`（`private-ledger-store.ts`）
  - 封印の後、`append` と `truncateTo` は、最初の文で `LedgerStoreRefused('store_sealed')` を投げる。lock の確認、ファイルを開く処理、書き込みより前に拒否する。
  - `read` は許可する。`isHeld` も変わらない。
  - 冪等で、最初の理由を保持する。解除する経路はない（`#sealed` を代入する箇所は 1 つだけ）。
  - 封印済みの store の `close()` は lock file を削除しない。
  - 封印していない store の動作は変わらない。
- Hard deadline（`reference-probe-orchestrator.ts`）。1 つの同期 callback の中で、次の順に処理する。
  1. fence を封印する
  2. staging writer を封印する
  3. `handle.store.sealWrites('hard_deadline')`
  4. `handle.journal.close()`
  5. cancellation を要求する
  6. 未消費の permit を消費する
  7. `TIMED_OUT` を返す
- Ownership journal の形式と検証規則は変えていない。既存の `close()` を使うだけ。
  - close の後、supervisor の追記は `false` になり、記録は `journalFailed` になる。RESOLVED は書かれない。
- 封印はプロセス内の制御で、プロセス間の排他ではない。

### Operator Recovery の前提条件（HD-0033 §2）

1. 旧 Runner のプロセスが終了したことを確認する。
2. 旧 Runner が起動した関連プロセスとプロセスグループ（`limactl`、Lima の hostagent、子プロセス）がすべて存在しないことを確認する。
   - PID が見当たらないことだけで安全と判断しない（PID は再利用される。グループの残存、別セッションでの起動もある）。
   - 確認の方法と結果は、Operator が記録する。
3. 1 と 2 を確認した後でのみ、`breakStaleRegistryLock` → `breakStaleLedgerLock`（token が必要）→ `openRunForRecovery` → `recoverRunAsync` → `recordRecovery` の順に進む。
4. 未解決の ownership が残る場合、`recordRecovery` は `process_ownership_unresolved_requires_human_gate` で拒否する。解決には別の人間判断が必要。

## 3. P2：Execution Fence の装着と同一性

- `referenceProbeBackendTransportRule` に事実を 2 つ追加し、switch の直後、permit・adapter・binding より前で判定する。
  - `fenceAttached`：無ければ `execution_fence_not_attached`
  - `fenceSealed`：封印済みなら `execution_fence_sealed`
- `probeBackendRule` は、装着した fence の実際の状態を渡す。
- `AsyncRealLimaTransport.run()` は、`#executionPermitted()` の直後で、REAL_GATED_PROBE に fence が無ければ `EXECUTION_NOT_AUTHORIZED` を返す。transfer と adapter より前で判定する。
  - `#executionPermitted` の各行は変えていない（`transfer-supervision.test.ts` が固定しているため）。
- 同一性
  - `AsyncRealLimaTransport.executionFenceIs(f)` と `ProbeSlotGuardBackend.fenceIs(f)` を追加した。どちらも同じインスタンスのときだけ true を返す。
  - orchestrator は `fenceBound()`（transport と guard の両方が watchdog の fence を持つこと）を 3 か所で確認する。backend の構築前、preflight の前、Controller の前。一致しなければ `EXECUTION_FENCE` / `execution_fence_identity_mismatch` で止まる。
  - `fenceAttached=true` は、装着されていることしか示さない。watchdog との結合は、この同一性の確認と、hard deadline の封印が transport に届くことの動的試験で確かめる。
- 変えていないもの：`lima-backend.ts`、`backendTransportRule`、REAL_GATED、TEST、Smoke provenance、factory、`REFERENCE_PROBE_TRANSPORT_AUTHORITY_ENABLED`（false）。

## 4. 試験（`test/wp-d-ha1-safety-closure.test.ts`、14 件）

| 要件 | 試験 | 種別 | 結果 |
| --- | --- | --- | --- |
| append・truncateTo の拒否、read の許可、冪等 | P1 store（1） | 動的 | PASS |
| 封印後の lock 保持、operator の token による解除、未封印の close は従来どおり | P1 store（2） | 動的 | PASS |
| Hard deadline 後の Controller による ledger 追記の拒否、journal への遅延追記の拒否、unhandled rejection なし | 本物の TEST Controller。削除命令（120 s）が hard deadline（soft 900 s + 60 s）をまたぐ。60 s 後に削除が終わると Controller は `store_sealed` で終わる。ledger・journal の bytes、lock token、primitive への命令数はすべて不変 | 動的 | PASS |
| 遅延 Controller と Operator Recovery の競合、未解決 ownership による Recovery の拒否 | Operator が lock を破り `openRunForRecovery` した後に旧 Controller が再開する。ledger と journal は hard deadline 時点のまま（RESOLVED なし）。`recordRecovery` は `process_ownership_unresolved_requires_human_gate` | 動的 | PASS |
| プロセスが残らない場合の競合 | Recovery の open と record の間に旧 store が append・truncateTo を試みても `store_sealed`。Recovery は cleaned で、ledger は不変 | 動的 | PASS |
| 通常終了と soft deadline の回帰 | どちらも cleaned、lock は解放、封印なし | 動的 | PASS |
| Fence 未装着・封印済みの拒否（規則） | 純粋な規則、判定順、型の外れた値 | 動的（純粋関数） | PASS |
| 別インスタンスの拒否（単体） | transport と guard。別の fence、copy、Proxy、look-alike | 動的 | PASS |
| 別インスタンスの拒否（orchestrator） | 別の fence を装着済みの transport は `TRANSPORT` / `execution_fence_attach_refused`。命令 0 件で、run は cleaned | 動的 | PASS |
| 同じ fence での TEST 経路、封印後の新規操作の拒否 | 封印後の Lima 命令は `COMMAND_REJECTED`。guard の create は `execution_fence_sealed` | 動的 | PASS |
| REAL_GATED・TEST・Smoke の不変 | `backendTransportRule`、`authorityOf`、`probeBackendRule`、factory の拒否 | 動的 | PASS |
| 到達できない配線 | 静的試験 3 件（`static:`） | 静的 | PASS |

- 動的に到達できないもの（flag が false で REAL_GATED_PROBE transport を作れない、または前の検査が先に拒否する）は、静的試験と Mutation だけで確認した。
  - transport の fence 必須の文
  - `probeBackendRule` に渡す事実
  - `fenceBound()` の 3 か所
  - hard deadline の順序
- HD-0032 の試験の修正は 2 か所（純粋規則の base に fence の事実を追加、固定行の更新）。

## 5. Mutation

ソース mutation 28 件（実行器 `/tmp/hd33/mut33.py`、毎回 SHA-256 で復元を確認）。すべて検出した。

- 動的試験で検出：17 件（L1–L8、O1、O2、O4、O9、A2、A3、A6、A7、A8）
- 静的試験だけで検出：11 件
  - O3（順序の入れ替え）
  - O5–O8、O10（`fenceBound()` の無効化と削除。別の fence は attach で先に拒否される）
  - O11（封印を microtask に遅らせる。Fake では Controller の書き込みがそれより後になる）
  - A1、A9（transport の fence 必須の文）
  - A4、A5（`probeBackendRule` の事実）
- 生存：0 件

## 6. 回帰と不変

| 検査 | 結果 |
| --- | --- |
| typecheck | 0 |
| npm test | 0（node 1420、Vitest 438、80） |
| prep check | 0（95） |
| check.test | 177 pass |
| ci.mjs | 0 |
| test:b1 | 107 pass / 2 skip |
| git diff --check | 0 |
| test:b2-entry | 155 pass（HD-0033-A1 の後） |

- 変えていないもの：controller.ts、controller-core.ts、run-registry.ts、ownership-journal.ts、reference-probe-permit.ts、reference-probe-gate.ts、lima-backend.ts、transport-authority.ts、execution-gate.ts、run-permit.ts、human-authorization.ts、guest-agent、package.json、package-lock.json、.github（`git diff --quiet` 0）。
- Golden 値と Human Gate の試験は回帰の中で PASS した。
- 実行禁止 flag は false のまま。`TRUSTED_REFERENCE_PROBE_KEYS` は空。本番 caps の `readClock`、`timer`、adapter は未結線のまま（check.test で固定）。

## 7. 停止と HD-0033-A1

- `tools/b2-entry/test/authorization-migration.test.mjs` は live Policy の phase を固定している。このファイルは HD-0033 の許可対象の外にある。
- Kiro は気付く前に一度このファイルを編集し、気付いた後に HEAD へ戻した（patch は `/tmp/hd33/b2-entry-amendment.patch`、SHA-256 `794d58b4…4b4b`）。その状態で `test:b2-entry` は 154 pass / 1 fail になり、Kiro は commit せずに停止した。
- その後、HD-0033-A1（停止後の判断で、事前承認ではない）で、このファイル 1 件の限定修正が承認された。
- patch の中身を確認した。変わるのは、コメント 1 行、試験の説明文、phase・scope の期待値、basis の期待値だけ（4 行削除、4 行追加）。
- 次のものは変えていない：`checkScope(l) === 'PHASE_NOT_B2_ENTRY_CLOSURE'`、混合と付け替えの拒否、凍結 fixture、過去の Authorization の検証。
- patch をそのまま適用した。経緯は `decisions/HD-0033-A1.md` に記録した。
- Policy の変更は不要と判断した。この試験はどの Denied 項目にも当たらず、過去の Policy 移行と同じく `authorization_policy_migration` の範囲に入るため。

## 8. HA-2 以降へ残るリスク

- 封印はプロセス内だけ。Runner プロセスが応答しなくなった場合（event loop が止まった場合）、hard deadline の処理そのものが動かない。プロセス間の排他は lock file と §2 の Operator 手順に依存する。
- journal を閉じると、hard deadline の後に実際に reap されたプロセスも未解決として残る。Recovery は毎回、人間の判断が必要になる（fail-closed）。
- REAL_GATED_PROBE の fence 必須は、flag が false のため静的試験と Mutation でしか確かめていない。本番の配線（HA-2）の後に、プロセスを起動しない自己検査で確かめること。
- `fenceBound()` は、別の fence が attach で先に拒否されるため、動的には到達しない多層防御。
- 本番の timer、trusted clock、trust anchor、approved adapter、本番 staging と registry root、VM config writer は未結線のまま。test root を名前で判定する規則も未変更。
