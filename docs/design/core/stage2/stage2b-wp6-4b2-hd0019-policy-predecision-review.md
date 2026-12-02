# Stage 2B WP6-4B2 — HD-0019 Production Authority Policy Pre-Decision Review

- 状態: **設計の文書だけ・未承認**。HD-0019 は **DRAFT — NOT APPROVED**。
- Policy Modification: NO-GO。Implementation: NO-GO。Production Authority Enablement: NO-GO。Production Execution: NO-GO。
- この文書のために、`prep-policy.json`・`tools/prep/check.mjs`・`tools/prep/check.test.mjs`・提案の artifact・Source・Test・既存の Decision・既存の設計書は変更していない。Test・Mutation・Lima・VM・Guest・実 OS の process は実行していない。production private root には access していない。
- 根拠の区分: **VERIFIED BY SOURCE**（`7033a91` / `5c8fefb` の source・tool・文書を読んだ）、**VERIFIED BY POLICY**（`prep-policy.json`、SHA-256 `24366323…1755` を読んだ）、**NOT_TESTED**、**NOT_PROVEN**、**OPEN**。
- 入力: HD-0019 の Step 1〜4 の静的監査、Basis と Policy Identity の最終監査（この会話の報告）、`decisions/HD-0001.md`、`decisions/HD-0018.md`、`stage2b-wp6-4b2-production-authority-final-review.md`、`stage2b-wp6-4b2-hd0018-safety-closure-review.md`。
- **改訂（Final Review Amendment、基準 `5c8fefb`）:** Basis の最終監査の結果を反映した。変えた節は §1・§5.2・§5.3・§5.4・§6.4・§6.6・§8・§9・§10・§11・§12。§6.4 の値の placeholder と、連動する file の一覧（5 → 6 件）が主な変更。

## 1. Executive Summary

1. **Policy の変更は限定的に必要**（Step 2）。REAL_GATED_RV の型・分岐と false の RV の flag は、既存の `runtime_validation_gate_wiring` の文言（「existing B2 gates, OS adapter and capability」）では覆えない。**A2: 2 項目だけを個別に明確化**する（`real_execution_gate_enablement`、`runner_integration_execution_constant_change`）。他の 3 つの GATE の項目は変えない。
2. **OS Adapter（Step 1）:** HD-0020 では REAL の primitive を consumer に渡す source を作らず、注入した operations だけの adapter にする。`real_os_primitive_release` は**変更しない**（例外は HD-0021 まで保留）。
3. **Registry / Ledger / Journal（Step 3）:** 既存の `production_private_ledger_write` の例外で足りる。新しい書き込みの例外は足さない。R3 の禁止を例外の文言に**明記する**（Policy の上の制約で、source では検査されない）。
4. **Checker と連動（Step 4、Basis の最終監査）:** Policy の変更は **6 つの file** に連動する（§5.3）。このうち `packages/runner-controller/src/runtime-validation-readiness.ts`（Policy の内容の SHA-256 の定数）と `tools/b2-entry/test/authorization-migration.test.mjs`（live の basis の完全一致）は、**明示の Human Decision が要る変更**として扱う。
5. **Phase と Basis（確定した推奨）:** 現行の phase と scope を**維持**する。basis は **B-update**: `stage2bAuditClosureCommit`・`date`・`approvalRecord` を更新し、`authorizedBy: "human"` を維持し、4 つの key とその順序は変えない。`stage2bAuditClosureCommit` には、この Policy の改訂を独立監査が監査した基準の commit を入れる（§5.4.2）。
6. **推奨:** この Review は GO（独立監査へ）。HD-0019 は §10 の Draft で人間が判断する。Policy の変更・実装・有効化・実行は NO-GO のまま。

## 2. Verified Baseline

| 確認 | 結果 | 根拠 |
| --- | --- | --- |
| HEAD / Branch（最初の版） | `7033a91104cfe020920cf48596b0c8ed6570186c` / `review/stage2b-wp6-4b1` | `git rev-parse HEAD`、`git branch --show-current` |
| HEAD（改訂の基準） | `5c8fefb51445c2e4c9e234a5ba775b85cba8f11b`（最初の版の commit） | `git rev-parse HEAD` |
| 作業ツリー | 追跡外の従来の 4 件だけ | `git status --porcelain` |
| Policy の SHA-256 | `24366323ad6cbc0e47102ae1cd47e3c1dd281b47b93a8c4e433d5e3bff701755` | `shasum -a 256` |
| HD-0018 | `APPROVED — CONDITIONAL ARCHITECTURE GO`。Implementation・Policy Modification・Production Authority Enablement・Production Execution はすべて NO | `decisions/HD-0018.md` |
| Policy の履歴 | 最後の変更は `7a1792e`（2026-11-10、「activate Stage 2B runtime validation one VM policy r9 (HD-0001)」） | `git log -- prep-policy.json` |
| Source の変化 | `41d0870` 以降は docs だけ | `git diff --name-only` |

## 3. Current Policy Contract（VERIFIED BY POLICY）

| 項目 | 値 |
| --- | --- |
| `phase` | `core-runner-runtime-validation-one-vm` |
| `productImplementationAuthorized` | `true` |
| `implementationAuthorizationScope` | `CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM` |
| `implementationAuthorizationBasis` | `{"stage2bAuditClosureCommit":"6189dfdc22d1ec61edc036237e7050df61ba9a8b","authorizedBy":"human","date":"2026-11-10","approvalRecord":"HD-0001"}` |
| `implementationAllowed` | 16 項目（`runtime_validation_gate_wiring`、`private_data_root_configuration`、`human_terminal_runtime_validation_one_vm` を含む） |
| `implementationDenied` | 114 項目（`real_os_primitive_release` は 51 番、例外なし） |
| `implementationDeniedExceptions` | 24 件。denied の list の順。例外は denied の項目ごとに 1 件で、他の項目に効かない |
| JSON Schema | repository にない（`git ls-files` で該当なし） |

対象の 3 件の例外（VERIFIED BY POLICY）:

| JSON Path | denied | exceptionAllowed | paths |
| --- | --- | --- | --- |
| `$.implementationDeniedExceptions[7]` | `production_private_ledger_write` | `["private_data_root_configuration"]` | `private-ledger-store.ts`、`run-registry.ts`、`ownership-journal.ts` |
| `$.implementationDeniedExceptions[8]` | `real_execution_gate_enablement` | `["runtime_validation_gate_wiring"]` | `["packages/runner-controller/**"]` |
| `$.implementationDeniedExceptions[21]` | `runner_integration_execution_constant_change` | `["runtime_validation_gate_wiring"]` | `["packages/runner-controller/**"]` |

Checker の契約（VERIFIED BY SOURCE、`tools/prep/check.mjs`）:

- `AUTHORIZATIONS_BY_PHASE`（529〜535 行）が phase から期待の authorization を選ぶ。`authorizationMatchesPolicy`（609〜622 行）が scope・basis・allowed・denied・exceptions を `JSON.stringify` の完全一致で比べ、basis に `PENDING_HUMAN_APPROVAL` があれば拒否する。basis の期待値は 516 行。
- `RUNTIME_VALIDATION_EXCEPTION_TABLE`（490〜503 行）は denied の項目ごとに `'RUN'`・`'GATE'`・明示の `[allowed, scope, paths]` を持つ。`'GATE'` は共有の `RUNTIME_VALIDATION_GATE_SCOPE`（489 行）を使う。`production_private_ledger_write` は明示の値。

Test の契約（VERIFIED BY SOURCE）:

- `tools/prep/check.test.mjs` 1744〜1771 行: 24 件の例外の denied の list の完全一致、key の形、paths の allowlist（1755 行）、GATE の 5 項目は `exceptionAllowed` だけ、ledger の範囲は正規表現（`explicit one-time CLOCK_INITIALIZED, forward-only clock records.*append-only, never deleted or rewritten by the Runner\.`）。
- 同 1729 行: `RV_BASIS`（完全一致）。1779〜1780 行: basis は人間の記録の形。1782 行: pin した 2 つの試験の SHA-256。
- 同 1737 行・1793〜1796 行: **live の `prep-policy.json` は `docs/design/core/stage2/proposed-prep-policy.stage2b.r9.json` と byte 単位で一致**。
- **`tools/b2-entry/test/authorization-migration.test.mjs` 33〜34 行: live の phase・scope と、basis を完全一致で固定**（`6189dfd…`、`2026-11-10`、`HD-0001`）。

Source の契約（VERIFIED BY SOURCE、`packages/runner-controller/src/runtime-validation-readiness.ts`）:

- 46 行 `STAGE_2B_POLICY_PHASE = 'core-runner-runtime-validation-one-vm'`。
- 55 行 `STAGE_2B_APPROVED_POLICY_CONTENT_SHA256 = 'f509c15a…414d'`。56 行 `STAGE_2B_POLICY_BASIS_KEYS`（4 つの key の並び）。
- `checkPolicyIdentityBytes`（233〜251 行）: live の bytes が署名された eim-v2 の manifest の SHA-256 と一致、phase と scope が定数と一致、**basis を除いた内容の canonical JSON の SHA-256 が 55 行の定数と一致**、basis の key の並びが固定、commit は 40 桁の hex の形だけ、`authorizedBy: 'human'`、`date` の形、`approvalRecord` が `HD-[A-Z0-9-]{4,64}` の形。
- `packages/runner-controller/test/stage2b-identity-binding.test.ts` 59 行が、live の内容の SHA-256 と定数の一致を確かめる。51〜52 行・99 行は試験用の basis で、live の basis の値には依存しない。

## 4. HD-0018 との整合

| HD-0018 の項目 | Policy への要求 | 本案 |
| --- | --- | --- |
| 1 HDR-02 / REAL_GATED_RV（CONDITIONAL YES） | 別の authority、default-deny を先に、未知の authority の拒否 | [8] の明確化で型と分岐を覆う。default-deny は Policy の変更なしで可（Step 2） |
| 2 HDR-03（CONDITIONAL YES、登録は HD-0021 まで禁止） | 限定した adapter | HD-0020 は注入の operations だけ。`real_os_primitive_release` は変えない |
| 5 WP6-5R（CONDITIONAL YES、未解決の run を持つ root から新しい root へ切り替えて実行しない） | Registry の brand と専用の open | 既存の [7] で足りる。R3 の禁止を [7] に明記 |
| 7 B2 Shared Module（不変条件 J） | B2 の Authority Boundary を維持 | A2 で B2 の 3 つの GATE の項目を変えない |
| 11 F-64B-16（R3 は承認しない） | — | [7] に R3 の禁止の文言 |
| §5 Authority Boundary（HD-0019 以降は独立の判断） | Policy の変更は HD-0019 だけ | 本文書は案。承認は §10 の Draft の人間の記録 |

矛盾は見つからない（静的な照合）。

## 5. Required / Optional / Forbidden Changes

### 5.1 Step 1〜4 の結果

| Step | 論点 | 結論 |
| --- | --- | --- |
| 1 | `real_os_primitive_release` | 禁止の対象は REAL の operations の primitive を binding の外の consumer に渡す source。`createNodeProcessPrimitive()`（引数なしで REAL）は既に export されているが、src のどの module も binding を import しないので無害（binding の注）。HD-0020 は注入の operations だけで例外は不要の見込み。HD-0021 で限定した例外が要る |
| 2 | REAL_GATED_RV | 既存の GATE の例外は B2 の既存の配線だけ。型・RV の分岐・false の flag は覆えない（WP6-0 の C2、HD-0007 の記録と一致）。default-deny は狭める変更で Policy の変更は不要。B2 の 4 つの消費者と CANDIDATE_RUN は等値の判定・参照なしで REAL_GATED_RV から権限を得ない（default-deny の前提） |
| 3 | Registry / Ledger / Journal | 既存の [7] で source は覆える。実際の書き込みは `PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED = false` が止める。この flag は B2 と共有で、HD-0021 で単純に true にしない。`DurableOwnershipJournal.open` は root も flag も確かめない（Authority Boundary の未解決の Finding） |
| 4 | check.mjs | 完全一致。A2 は表の構造で実現可。R3 の文言は check.mjs も変える。r9 との byte の一致。Schema なし |
| Basis の最終監査 | basis と Policy の識別 | `stage2bAuditClosureCommit` は提案の版ごとに、その版の監査の終了の commit に更新されてきた。B-update が意味に合う。basis の変更は b2-entry の試験にも連動する（§5.3 の 6） |

### 5.2 分類

| 区分 | 変更 | 理由 |
| --- | --- | --- |
| **REQUIRED** | [8] `real_execution_gate_enablement` の `exceptionScope` の明確化 | REAL_GATED_RV の型と分岐は既存の文言の外 |
| **REQUIRED** | [21] `runner_integration_execution_constant_change` の `exceptionScope` の明確化 | false の RV の flag（新しい実行の定数）は既存の文言の外 |
| **REQUIRED（人間の指示による）** | [7] `production_private_ledger_write` に R3 の禁止を明記 | HD-0018 の項目 5・11 を Policy でも固定する |
| **REQUIRED** | basis の B-update（§5.4.2） | 改訂した版と、その版の監査と承認を組で記録する |
| **REQUIRED（連動）** | `tools/prep/check.mjs`・`tools/prep/check.test.mjs`・r10 | §5.3 の 2〜4 |
| **REQUIRED（連動、明示の Human Decision が要る）** | `runtime-validation-readiness.ts` の定数、`tools/b2-entry/test/authorization-migration.test.mjs` の basis の期待値 | §5.3 の 5〜6 |
| OPTIONAL | check.test に [7]・[8]・[21] の新しい文言の assertion を足す | 文言の退行を検出する |
| **FORBIDDEN（今の段階）** | `real_execution_gate_enablement` 以外の GATE の 3 項目（`approved_os_adapter_registration`、`production_capability_enablement`、`real_os_binding_execution_enablement`）の変更 | 有効化の段階の項目。A1 を採らない |
| FORBIDDEN | `real_os_primitive_release` の変更（例外の追加を含む） | HD-0021 まで保留 |
| FORBIDDEN | REAL_GATED_RV の実行の有効化、RV の flag を true にすること、既存の production の flag・鍵・adapter の登録・pin の変更、`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED` の変更 | HD-0021 |
| FORBIDDEN | 新しい書き込みの例外（registry・ledger・journal） | 既存の [7] で足りる |
| FORBIDDEN | basis の key の追加・削除・並びの変更（C 案） | readiness の `STAGE_2B_POLICY_BASIS_KEYS`（Source）に波及し、必要がない |
| FORBIDDEN | `implementationAllowed`・`implementationDenied` の項目の増減、paths の拡大、phase・scope の変更 | 必要がない |
| 不要（変更しない） | 他の 21 件の例外、`schemaVersion`、`minimumNodeMajor`、`newWorkspaceMcpServersAllowed`、`baselineSha256` | 本案の論点に関係しない |

### 5.3 変更が要る file（HD-0019 の承認後の候補、6 件）

| # | file | 変更 | 根拠 | 承認の扱い |
| --- | --- | --- | --- | --- |
| 1 | `prep-policy.json` | [7]・[8]・[21] の `exceptionScope` と basis（§6） | — | HD-0019 |
| 2 | `tools/prep/check.mjs` | 表の `production_private_ledger_write` の scope の文字列。`real_execution_gate_enablement` と `runner_integration_execution_constant_change` を `'GATE'` から明示の `[['runtime_validation_gate_wiring'], <新しい文言>, RUNTIME_VALIDATION_RC_PATHS]` に置き換える。`RUNTIME_VALIDATION_GATE_SCOPE` は変えない。516 行の basis を B-update の値にする | 完全一致（609〜622 行） | HD-0019 |
| 3 | `tools/prep/check.test.mjs` | `RV_PROPOSED_POLICY` を r10 に（1737 行）。`RV_BASIS` を B-update の値に（1729 行）。任意で新しい文言の assertion | 1729・1737・1793〜1796 行 | HD-0019 |
| 4 | `docs/design/core/stage2/proposed-prep-policy.stage2b.r10.json`（新規） | 変更後の Policy と byte 単位で同一。r9 は上書きしない | check.test 1795 行 | HD-0019 |
| **5** | `packages/runner-controller/src/runtime-validation-readiness.ts` | 55 行 `STAGE_2B_APPROVED_POLICY_CONTENT_SHA256` を変更後の内容（basis を除く canonical JSON）の SHA-256 にする。46 行（phase）・56 行（basis の key）は変えない | `checkPolicyIdentityBytes` 244 行。変えなければ readiness の `policy_identity` が NOT_VERIFIED になり、`stage2b-identity-binding.test.ts` 59 行が失敗する見込み（NOT_TESTED） | **明示の Human Decision が要る**（Source の変更） |
| **6** | `tools/b2-entry/test/authorization-migration.test.mjs` | 34 行の basis の期待値を B-update の値にする。33 行の phase・scope は変えない | 34 行の完全一致。変えなければ b2-entry の試験が失敗する見込み（NOT_TESTED） | **明示の Human Decision が要る**（人間の指示の当初の 4 file の外の Test の変更） |

- 1・5 の値は、変更後の Policy から計算する（今は計算していない）。
- **この 6 件の外の影響（OPEN、対象を広げない）:**
  - `tools/b2-entry/lib/authorization.mjs` は退役した authorization（2026-11-04、commit `5bcd222`）を参照する注を持つ（VERIFIED BY SOURCE、2・11 行）。live の Policy に連動するかは読んでいない。
  - `packages/runner-controller/src/code-integrity.ts`（167・317・322 行）は `prep-policy.json` を読む。integrity の manifest の対象に入るが、値を固定しているかは読んでいない。
  - `prep-policy.json` を読む他の試験（`execution-gate.test.ts`、`execution-integrity.test.ts`、`os-lifecycle-harness` 系、`stage2b-identity-binding.test.ts` ほか、`git grep` で 14 件）が live の値に依存するかは読んでいない。
  - `docs/design/core/stage2/stage2b-r7-security-closure.md` 25 行は旧い定数の値を記録した過去の文書で、変更しない。

### 5.4 Basis と Phase の扱い

#### 5.4.1 Phase（維持）

- **判断:** 現行の phase `core-runner-runtime-validation-one-vm` と scope `CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM` を維持する。`AUTHORIZATIONS_BY_PHASE`、readiness の `STAGE_2B_POLICY_PHASE`、check.test の phase の一覧、b2-entry の試験の 33 行は変わらない。
- **新しい phase との違い:** 新しい phase にすると、旧い phase の固定 fixture と `RETIRED_AUTHORIZATIONS_BY_PHASE` での退役、readiness の phase の定数（Source）、check.test の phase の一覧（1507・1533・1687・1746 行ほか）、b2-entry の試験の 33 行が変わる。改訂は同じ scope の中の文言の明確化なので、維持の方が変更は小さい。
- **前例:** 現行の phase は `7a1792e`（HD-0001）で有効になり、以後 `prep-policy.json` を変えた commit はない。`git log` の過去の 8 件はすべて phase の移行で、**同じ phase の中で Policy の内容を変えた前例はない**（§9 の残存リスク）。
- **Policy の版の識別（phase を維持する場合）:** 次の組を HD-0019 の記録に残し、版を一意に識別する。

| 識別子 | HD-0001 の版（今） | HD-0019 の版（案） |
| --- | --- | --- |
| Decision | HD-0001 | HD-0019 |
| 提案の artifact | r9（`proposed-prep-policy.stage2b.r9.json`） | r10（新規。r9 は残す） |
| Policy の SHA-256 | `24366323…1755`（HD-0001 の `Final-Policy-SHA256`） | 変更後に計算して記録（= r10 の SHA-256） |
| Audited Baseline Commit | `6189dfd…`（basis の `stage2bAuditClosureCommit`） | §5.4.2 の値（basis にも入る） |
| Decision-Date | `2026-11-10`（basis の `date`） | HD-0019 の Decision-Date（basis にも入る） |
| readiness の内容の SHA-256 | `f509c15a…414d` | 変更後に計算して記録 |

- 署名される eim-v2 の manifest は Policy の SHA-256 を束ねる。HD-0019 の後の grant は新しい SHA-256 に対して署名する（既存の grant はない）。

#### 5.4.2 Basis（B-update に確定した推奨）

- **フィールドの意味（VERIFIED BY SOURCE）:**
  - `stage2bAuditClosureCommit` は、Policy の提案の版が監査を通ったときの基準の commit。版ごとに更新されてきた: `9672e99…`（r5、`stage2b-r4-audit-closure.md` 39 行）→ `921f72e…`（r6、`stage2b-policy-final-package.md` 16 行）→ `ac17d5b…`（`stage2b-r6-audit-closure.md` 112 行）→ `139a81a…`（r8、`stage2b-r7-security-closure.md` 123 行）→ `6189dfd…`（有効化の直前の commit。`7a1792e` の祖先）。
  - `authorizedBy`・`date`・`approvalRecord` は人間の承認の記録。r4 の監査で「提案の作成日は承認の記録ではない」と指摘され、承認のときに人間の日付と decision id を入れる形になった（`stage2b-r4-audit-closure.md` 35〜43 行）。
- **B-update の値:**

| key（順序は変えない） | 今 | HD-0019 の版 |
| --- | --- | --- |
| `stage2bAuditClosureCommit` | `6189dfdc22d1ec61edc036237e7050df61ba9a8b` | **この Policy の改訂を独立監査が監査した基準の commit**（40 桁）。人間が HD-0019 の Audited Baseline として記録した値と同じにする |
| `authorizedBy` | `human` | `human`（維持） |
| `date` | `2026-11-10` | HD-0019 の Decision-Date |
| `approvalRecord` | `HD-0001` | `HD-0019` |

- **Audited Baseline Commit の候補:** 監査されていない commit は値にしない。
  - `5c8fefb`（最初の版）は、連動する file の一覧（b2-entry の試験）が欠けていたので、**候補にしない**。
  - 候補は、**この改訂の commit**（独立監査に回すもの）。独立監査がこの commit を監査して終えたときに、人間が HD-0019 の Audited Baseline として確定する。監査で修正が要れば、修正の後の監査済みの commit が候補になる。Kiro は値を決めない（OPEN）。
- **比較（A / B / C）:** A（commit を維持して承認だけ更新）は、commit が HD-0018・HD-0019 の監査より前の基準を指し、承認の記録と別の時点を示すので採らない。C（basis の schema の変更）は readiness の `STAGE_2B_POLICY_BASIS_KEYS`（Source）と `stage2b-identity-binding.test.ts` に波及し、必要がないので採らない。A と B の変更の file の集合は同じ（§5.3 の 1・2・3・4・6）。
- **readiness への影響:** basis は内容の SHA-256 の計算から除かれる（241〜244 行）ので、B-update は 55 行の定数に影響しない。readiness の basis の検査（4 つの key の並び、40 桁の commit、`human`、日付の形、`HD-0019` の形）は通る見込み（VERIFIED BY SOURCE、NOT_TESTED）。readiness の結果の文言は `Stage 2B policy approved in HD-0019` になる（251 行）。
- HD-0001 の記録と r9 は変更しない（過去の Decision の改変ではない）。

## 6. Proposed Policy Diff（Policy は変更していない）

現在値は `prep-policy.json` から読んだ文字列（VERIFIED BY POLICY）。提案値は現在値の末尾に文を足す形。

### 6.1 `$.implementationDeniedExceptions[8].exceptionScope`（`real_execution_gate_enablement`）

```diff
- "Only wiring the existing B2 gates, OS adapter and capability for the RUNTIME_VALIDATION_1VM operation under packages/runner-controller, with tests that the CANDIDATE_RUN entry, CANDIDATE_RUN in CANDIDATE_OPERATIONS_ENABLED and the B2_SMOKE_1VM operation stay refused."
+ "Only wiring the existing B2 gates, OS adapter and capability for the RUNTIME_VALIDATION_1VM operation under packages/runner-controller, with tests that the CANDIDATE_RUN entry, CANDIDATE_RUN in CANDIDATE_OPERATIONS_ENABLED and the B2_SMOKE_1VM operation stay refused. It also covers one runtime-validation-specific transport authority value REAL_GATED_RV, its type and its refusing branches only: backendTransportRule refuses every unknown authority value before REAL_GATED_RV is added; a REAL_GATED_RV transport is constructed only from a production run lease of a consumed RUNTIME_VALIDATION_1VM authorization; every B2 production branch (both execution orchestrators, measured evidence, the smoke evidence class) refuses it; the B2 gates, REAL_EXECUTION_ENABLED, LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED, the B2 constants and TRUSTED_HUMAN_AUTHORIZATION_KEYS stay unchanged; no REAL_GATED_RV transport runs a command while its runtime-validation flag is false."
```

| 観点 | 内容 |
| --- | --- |
| 変更理由 | Step 2: 型と分岐は既存の文言の外 |
| 必要な HD-0018 の判断 | 項目 1・7・10 |
| 新しく生じる Authority | REAL_GATED_RV の値を source に置く権限。実行の権限ではない |
| 誤って許可されうる操作 | 文言が「refusing branches only」でない読み方をされ、RV の実行の分岐が有効にされること。B2 の分岐への混入 |
| Fail-closed 条件 | default-deny が先。flag が false の間は command を通さない。B2 の 4 つの消費者は等値で拒否 |
| 検証 | §8 の S-1〜S-4、M-1〜M-3 |
| Human Decision | HD-0019 の 2a |

### 6.2 `$.implementationDeniedExceptions[21].exceptionScope`（`runner_integration_execution_constant_change`）

```diff
- "Only wiring the existing B2 gates, OS adapter and capability for the RUNTIME_VALIDATION_1VM operation under packages/runner-controller, with tests that the CANDIDATE_RUN entry, CANDIDATE_RUN in CANDIDATE_OPERATIONS_ENABLED and the B2_SMOKE_1VM operation stay refused."
+ "Only wiring the existing B2 gates, OS adapter and capability for the RUNTIME_VALIDATION_1VM operation under packages/runner-controller, with tests that the CANDIDATE_RUN entry, CANDIDATE_RUN in CANDIDATE_OPERATIONS_ENABLED and the B2_SMOKE_1VM operation stay refused. It also covers adding one runtime-validation-specific execution flag for REAL_GATED_RV whose value is false; setting it to true needs a separate Human Decision. No existing execution constant changes."
```

| 観点 | 内容 |
| --- | --- |
| 変更理由 | Step 2: 新しい実行の定数は既存の文言の外 |
| 必要な HD-0018 の判断 | 項目 1 |
| 新しく生じる Authority | false の定数を 1 つ置く権限 |
| 誤って許可されうる操作 | 値を true にすること（文言で禁止）、既存の B2 の定数の変更（文言で禁止） |
| Fail-closed 条件 | 値は `false as const`。true にする diff は文言の外 |
| 検証 | §8 の S-5、S-6、M-4 |
| Human Decision | HD-0019 の 2b |

- flag の名前と置き場所は OPEN。production の flag の監査の期待値（11 → 12）が変わる。

### 6.3 `$.implementationDeniedExceptions[7].exceptionScope`（`production_private_ledger_write`、R3 の禁止）

```diff
- "Only the run ledgers, the private run registry (consumed nonces and the durable clock high-water mark: explicit one-time CLOCK_INITIALIZED, forward-only clock records, the clock head file) and the ownership journals of RUNTIME_VALIDATION_1VM runs under the human-chosen private data root outside the repository and outside temporary and cloud-synchronized folders (owner-only 0700, no symlink, closed layout, H-04); append-only, never deleted or rewritten by the Runner. Kiro never reads it."
+ "Only the run ledgers, the private run registry (consumed nonces and the durable clock high-water mark: explicit one-time CLOCK_INITIALIZED, forward-only clock records, the clock head file) and the ownership journals of RUNTIME_VALIDATION_1VM runs under the human-chosen private data root outside the repository and outside temporary and cloud-synchronized folders (owner-only 0700, no symlink, closed layout, H-04); append-only, never deleted or rewritten by the Runner. Kiro never reads it. A registry root that holds an unresolved or unclosed run is never replaced by, or switched to, another registry root to recover or bypass that run, and no run is executed against another root while it is unresolved."
```

| 観点 | 内容 |
| --- | --- |
| 変更理由 | HD-0018 の項目 5・11（R3 は承認しない、未解決の run を持つ root から切り替えて実行しない） |
| 新しく生じる Authority | なし（制限の追加） |
| 誤って許可されうる操作 | なし |
| Fail-closed 条件 | **Policy の上の制約だけ。source はこの文言を検査せず、実装上の保証にならない**（Step 4）。担保は Decision と人間の手順 |
| 検証 | check.mjs の完全一致（文言の存在）、check.test 1768 行の正規表現は部分一致なので通る見込み（NOT_TESTED） |
| Human Decision | HD-0019 の 3 |

### 6.4 basis（B-update）

```diff
  "implementationAuthorizationBasis": {
-   "stage2bAuditClosureCommit": "6189dfdc22d1ec61edc036237e7050df61ba9a8b",
+   "stage2bAuditClosureCommit": "<HD-0019 の Audited Baseline Commit（独立監査が監査した 40 桁の commit。§5.4.2）>",
    "authorizedBy": "human",
-   "date": "2026-11-10",
-   "approvalRecord": "HD-0001"
+   "date": "<HD-0019 の Decision-Date（YYYY-MM-DD）>",
+   "approvalRecord": "HD-0019"
  }
```

- 4 つの key とその順序は変えない。placeholder の文字列はこの文書の中だけのもので、Policy に入れない（`PENDING_HUMAN_APPROVAL` の形も使わない）。

### 6.5 Checker の差分案（`tools/prep/check.mjs`、変更していない）

```diff
   production_private_ledger_write: [['private_data_root_configuration'], '<6.3 の提案値>', ['packages/runner-controller/src/private-ledger-store.ts', 'packages/runner-controller/src/run-registry.ts', 'packages/runner-controller/src/ownership-journal.ts']],
-  real_execution_gate_enablement: 'GATE', b2_p2_and_later_execution_features: 'RUN', …
+  real_execution_gate_enablement: [['runtime_validation_gate_wiring'], '<6.1 の提案値>', RUNTIME_VALIDATION_RC_PATHS], b2_p2_and_later_execution_features: 'RUN', …
-  runner_integration_execution_constant_change: 'GATE', guest_agent_execution: 'RUN', …
+  runner_integration_execution_constant_change: [['runtime_validation_gate_wiring'], '<6.2 の提案値>', RUNTIME_VALIDATION_RC_PATHS], guest_agent_execution: 'RUN', …
-  basis: {stage2bAuditClosureCommit: '6189dfdc22d1ec61edc036237e7050df61ba9a8b', authorizedBy: 'human', date: '2026-11-10', approvalRecord: 'HD-0001'},
+  basis: {stage2bAuditClosureCommit: '<6.4 の値>', authorizedBy: 'human', date: '<6.4 の値>', approvalRecord: 'HD-0019'},
   // RUNTIME_VALIDATION_GATE_SCOPE と他の 3 つの 'GATE' の項目は変えない。
```

### 6.6 Test の差分案（変更していない）

`tools/prep/check.test.mjs`:

```diff
-const RV_BASIS={stage2bAuditClosureCommit:'6189dfdc22d1ec61edc036237e7050df61ba9a8b',authorizedBy:'human',date:'2026-11-10',approvalRecord:'HD-0001'};
+const RV_BASIS={stage2bAuditClosureCommit:'<6.4 の値>',authorizedBy:'human',date:'<6.4 の値>',approvalRecord:'HD-0019'};
-const RV_PROPOSED_POLICY=path.join(ROOT,'docs/design/core/stage2/proposed-prep-policy.stage2b.r9.json');
+const RV_PROPOSED_POLICY=path.join(ROOT,'docs/design/core/stage2/proposed-prep-policy.stage2b.r10.json');
 // 任意: [7]・[8]・[21] の新しい文言の assertion、他の 3 つの GATE の項目が RUNTIME_VALIDATION_GATE_SCOPE のままであることの assertion。
```

`tools/b2-entry/test/authorization-migration.test.mjs`（明示の Human Decision が要る）:

```diff
-  assert.deepEqual(l.implementationAuthorizationBasis, { stage2bAuditClosureCommit: '6189dfdc22d1ec61edc036237e7050df61ba9a8b', authorizedBy: 'human', date: '2026-11-10', approvalRecord: 'HD-0001' });
+  assert.deepEqual(l.implementationAuthorizationBasis, { stage2bAuditClosureCommit: '<6.4 の値>', authorizedBy: 'human', date: '<6.4 の値>', approvalRecord: 'HD-0019' });
```

`packages/runner-controller/src/runtime-validation-readiness.ts`（Source、明示の Human Decision が要る）:

```diff
-export const STAGE_2B_APPROVED_POLICY_CONTENT_SHA256 = 'f509c15a1af14d4f4fe89e493f237c87535bf7a07f155475211ce1dd537f414d' as const;
+export const STAGE_2B_APPROVED_POLICY_CONTENT_SHA256 = '<変更後の Policy の basis を除いた canonical JSON の SHA-256>' as const;
```

- check.test 1755 行の paths の allowlist は、paths を変えないので変わらない。24 件の例外の list（1749 行）も変わらない。
- Schema がないので、整合は check.mjs・check.test・readiness・b2-entry の試験の照合だけで決まる。**VALIDATED とは書かない（NOT_PROVEN）**。

## 7. Authority Expansion Analysis

| 対象 | 変更前 | 変更後（本案） | 拡大の有無 |
| --- | --- | --- | --- |
| B2 Orchestrator（2 つ） | `=== 'REAL_GATED'` だけで B2 の binding（`execution-orchestrator.ts` 239 行、`async-execution-orchestrator.ts` 277 行） | 文言は変わらず、REAL_GATED_RV を拒否することを [8] で要求 | なし |
| B2 Smoke | `smokeEvidenceClassFor` は REAL_GATED 以外を `'unverified'` か synthetic | 同じ | なし |
| Measured Evidence | `!== 'REAL_GATED'` で `approved_os_process_adapter` が欠ける | 同じ | なし |
| CANDIDATE_RUN | authority の値を読む箇所なし、`CANDIDATE_OPERATIONS_ENABLED = false as const` | 同じ | なし |
| TEST | TEST の lease・gate・adapter・writer は production の lease を作れない | 同じ（[8] は production の lease からだけと書く） | なし |
| 他の 3 つの GATE の項目 | 既存の B2 の配線 | 変えない（A2） | なし |
| 実行の例外（RUN の 14 項目） | 人間の Terminal の実行 | 変えない | なし |
| Registry | [7] の範囲、flag false | R3 の禁止を追加 | 縮小 |
| readiness の内容の digest | `f509c15a…` | 変更後の内容の digest | **なし**: 定数は「どの Policy の内容を承認済みとみなすか」の照合で、実行の権限を与えない。readiness の他の項目（鍵、pin、adapter ほか）は今も NOT_VERIFIED |
| basis | HD-0001 | HD-0019 | なし（記録の更新） |
| 新しく生じるもの | — | REAL_GATED_RV の値と拒否の分岐を source に置く権限、false の flag を置く権限 | **実装の権限だけ。有効化・実行の権限は生じない** |

- 分離: (1) 実装（HD-0020）に要るのは [8]・[21] の明確化だけ。(2) 有効化（HD-0021）には flag を true にする判断、`real_os_primitive_release` の例外、adapter の登録、鍵、pin、RV 専用の registry の open の条件が要る。(3) 実行（HD-0022）は既存の RUN の例外（人間の Terminal）で扱う。
- 前提: `backendTransportRule` の default-deny を先に入れる（今は未知の値を受ける、VERIFIED BY SOURCE `lima-backend.ts` 167〜171 行）。

## 8. Security / Regression Plan（実行しない。NOT_TESTED。実行の権限は別の Human Decision）

| ID | 種類 | 内容 |
| --- | --- | --- |
| S-1 | Static | 変更後の Policy と check.mjs の期待値が完全一致（`node tools/prep/check.mjs`） |
| S-2 | Static | 変更後の Policy と r10 が byte 単位で一致、r9 は変わらない（SHA-256） |
| S-3 | Static | `RUNTIME_VALIDATION_GATE_SCOPE` と他の 3 つの GATE の項目が変わらない |
| S-4 | Static | 変更前後の Policy の diff が [7]・[8]・[21] の `exceptionScope` と basis だけ |
| S-5 | Static | `implementationAllowed`・`implementationDenied`・例外の数（24）・paths・phase・scope・basis の key の並びが変わらない |
| S-6 | Static | readiness の 55 行の定数が変更後の内容の SHA-256 と一致 |
| S-7 | Static | basis の値が check.mjs 516 行・check.test 1729 行・b2-entry の試験 34 行・HD-0019 の記録（Audited Baseline、Decision-Date）の 5 か所で一致 |
| R-1 | Regression | `node --test tools/prep/check.test.mjs`、`node tools/prep/check.mjs`、`node --test tools/b2-entry/test/`、`npm test`（`stage2b-identity-binding.test.ts` を含む）、pin した 2 つの試験の SHA-256 |
| R-2 | Synthetic | CANDIDATE_RUN と B2_SMOKE_1VM の拒否（既存の `stage2b-refusal-boundary.test.ts`） |
| R-3 | Synthetic | 未知の authority・鍵なし・flag false・adapter なし・pin なし・production の registry の未許可の open で拒否（HD-0020 の実装の試験。Policy の変更だけでは示せない） |
| M-1 | Mutation | Policy の [8] の文言を 1 文字変える → S-1 が検出 |
| M-2 | Mutation | 他の GATE の項目に [8] の文言を入れる → S-1・S-3 が検出 |
| M-3 | Mutation | r10 と live の 1 byte の差 → S-2（check.test 1795 行）が検出 |
| M-4 | Mutation | [21] の文言から「value is false」を消す → S-1 が検出（意味の検査ではなく文字列の一致） |
| M-5 | Mutation | readiness の 55 行の定数を旧い値のまま → `stage2b-identity-binding.test.ts` 59 行が検出 |
| M-6 | Mutation | [7] の R3 の文を消す → S-1 が検出。**R3 の振る舞いそのものは検出できない（NOT_PROVEN）** |
| M-7 | Mutation | basis の commit を 1 か所だけ旧い値のまま → S-7（check.mjs・check.test・b2-entry の試験の完全一致）が検出 |

- R3 禁止の維持と Human Gate の迂回の防止は、文言の存在の検査だけで、振る舞いの検査ではない。

## 9. Residual Risks

| 項目 | 区分 |
| --- | --- |
| **同じ phase の中で Policy の内容を変える前例がない**（過去の 8 件はすべて phase の移行） | OPEN（人間が §10 の 4 で判断） |
| HD-0019 の Audited Baseline Commit は独立監査の後に人間が確定する。Kiro は値を決めない | OPEN |
| readiness の `STAGE_2B_APPROVED_POLICY_CONTENT_SHA256` の変更（Source） | 明示の Human Decision が要る |
| `tools/b2-entry/test/authorization-migration.test.mjs` の basis の期待値の変更（Test） | 明示の Human Decision が要る |
| 6 件の外の影響（`tools/b2-entry/lib/authorization.mjs`、`code-integrity.ts`、`prep-policy.json` を読む他の試験） | OPEN（未読、対象を広げない） |
| R3 の禁止は source で検査されない | NOT_PROVEN |
| Policy の JSON Schema がない | NOT_PROVEN |
| 文言の意味（「refusing branches only」など）は機械的に検査されない | NOT_PROVEN |
| `DurableOwnershipJournal.open` は root も flag も確かめない | OPEN（Authority Boundary の Finding、HD-0020 の設計で扱う） |
| 共有の `PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED` を HD-0021 で単純に true にすると B2 の registry も開ける（B2 の鍵が空であることだけが歯止め） | OPEN（HD-0021 で RV 専用の open を要求） |
| 同期の `execution-orchestrator.ts` の authorization と registry の open の順序 | OPEN（未読） |
| RV の flag の名前と置き場所、production の flag の数の監査 | OPEN |
| 変更後の Policy の SHA-256 は署名される eim-v2 の manifest に入る。既存の grant はない | 情報 |
| N-B7 / N-B8 / N-B9、HD-0018 §4 の Deferred Items | 未解決 |

## 10. Human Decision Draft — HD-0019

```
Decision-ID: HD-0019 (proposed)
Decision-Status: DRAFT — NOT APPROVED
Decision-Date: (human)
Audited Baseline: (the commit independently audited for this Policy revision; human)
Scope: prep-policy.json clarification for REAL_GATED_RV (A2) and the R3 prohibition, with basis B-update and the dependent checker, tests, readiness constant and proposal artifact
Implementation-Authorized: NO
Policy-Modification-Authorized: (YES / NO — human)
Production-Authority-Enablement: NO
Production-Execution-Authorized: NO

人間は各欄に記す。

1. A2 の採否（5 つの GATE の項目を一括で変えず、2 項目だけを個別に明確化する）:            YES / NO
2. 対象 2 項目の変更内容:
   2a. $.implementationDeniedExceptions[8]（real_execution_gate_enablement）の文言（§6.1 または人間の文言）:  YES / NO / 修正
   2b. $.implementationDeniedExceptions[21]（runner_integration_execution_constant_change）の文言（§6.2）:      YES / NO / 修正
3. R3 の禁止の追加（$.implementationDeniedExceptions[7]、§6.3）:                                  YES / NO / 修正
4. 現行の phase と scope の維持（§5.4.1。同じ phase の中の内容の変更に前例がないことを確認した上で）: YES / NO
5. basis の B-update（§5.4.2、§6.4）:                                                             YES / NO
   - stage2bAuditClosureCommit = 上の Audited Baseline（40 桁）
   - date = 上の Decision-Date
   - approvalRecord = HD-0019
   - authorizedBy = human、4 つの key とその順序は変えない
6. 連動する file の変更の承認（§5.3）:
   6a. prep-policy.json:                                                                            YES / NO
   6b. tools/prep/check.mjs（§6.5）:                                                               YES / NO
   6c. tools/prep/check.test.mjs（§6.6）:                                                          YES / NO
   6d. docs/design/core/stage2/proposed-prep-policy.stage2b.r10.json（新規、r9 は上書きしない）:  YES / NO
   6e. packages/runner-controller/src/runtime-validation-readiness.ts の STAGE_2B_APPROVED_POLICY_CONTENT_SHA256（Source の 1 定数）: YES / NO
   6f. tools/b2-entry/test/authorization-migration.test.mjs 34 行の basis の期待値（Test）:     YES / NO
   - 上の 6 件の外の file は変更しない。外の影響が見つかれば停止して報告する。
7. 安全性の条件（承認しても変わらない境界）:
   - Policy で変えるのは 3 つの exceptionScope（[7]・[8]・[21]）と basis だけ。
   - A2 を採り、他の GATE の例外（approved_os_adapter_registration、production_capability_enablement、real_os_binding_execution_enablement）は変えない。
   - real_os_primitive_release は変えない。
   - REAL_GATED_RV の実行を有効にしない。RV の flag は false のまま。
   - 既存の production の flag、鍵、adapter の登録、pin は変えない。PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED も変えない。
   - R3 の禁止は Policy の文言だけで、実装上の保証にならない。
   - readiness の digest の更新は Production の実行の権限を与えない。
   - HD-0019 は β1・β2 の実装（HD-0020）を承認しない。有効化は HD-0021、実行は HD-0022。HD-0020 以降は NO-GO を維持する。
8. 検証の条件:
   - 変更後の Policy・check.mjs・check.test.mjs・r10・readiness の定数・b2-entry の試験の整合を検証する（§8 の S-1〜S-7）。
   - 必要な試験の実行（§8 の R-1 ほか）の権限は、別の Human Decision で明示する:          別途 / この Decision で許可（範囲を記す）
   - 変更後の Policy の SHA-256、r10 の SHA-256、readiness の定数の値、basis の値を記録する。
   - 独立監査の後でなければ HD-0020 に進まない。

- GO / NO-GO の推奨: 本文書の独立監査の後に人間が判断。
```

## 11. Final GO / NO-GO Recommendation

| 対象 | 推奨 |
| --- | --- |
| この Review（改訂版） | **GO**（独立監査へ） |
| HD-0019 | 独立監査の後、§10 の各欄を人間が判断。**DRAFT のまま** |
| HD-0019 を正式に判断できる状態か | 監査の後、人間が Audited Baseline と Decision-Date を確定し、6e・6f と試験の実行の権限を判断すれば判断できる。6 件の外の影響（§5.3 の OPEN）は、変更の作業の中で見つかれば停止する |
| Policy Modification | **NO-GO**（HD-0019 の承認まで） |
| HD-0020（実装） | **NO-GO** |
| HD-0021（有効化）、HD-0022（実行） | **NO-GO** |

## 12. Procedure Compliance

- 最初の版（`5c8fefb`）の作成の前の HD-0019 の事前監査で、Tool Call の並列の発行が **2 回**あった（どちらも読み取りだけ）:
  1. 最初の試行の Policy の読み取りで、2 つのコマンドを同時に発行した。報告して停止した。
  2. 再開の後、`check.mjs` の `grep` と、その結果に依存する読み取りを同時に発行した。報告して停止した。
- Step 1〜4、最初の版の作成（Step 5）、Basis の最終監査、この改訂では、Tool Call を 1 回に 1 つだけ発行し、結果を確かめてから次へ進んだ（違反 0 回）。
- 最初の版では、書いた版が指定の 12 節の構成と合わなかったため、commit の前に 1 回の書き込みで節の番号と相互の参照を直した。
- この改訂は、既存の文書 1 file の全体を 1 回で書き直した。再読・SHA-256・diff・commit・commit の検証・push は、この後に 1 つずつ行う。
