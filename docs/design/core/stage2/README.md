# Stage 2 Independent Runner Integration: 準備報告（PROPOSED・未適用・未実行）

状態: PROPOSED。`prep-policy.json`・`tools/prep/**`・`tools/b2-entry/**`・製品 code は変更していない。
作成: 2026-11-09、基点 HEAD `3c445ad`（Policy `CORE_GENERATOR_CODE_ONLY`）。Human Decision H0（Stage 2 = Independent Runner
Integration、Stage 3 = Measured Verification / REAL_OS Evidence、Stage 4 = Share / Receive / Re-run、Stage 5 = Packaging / Release）。
Stage 2 の実装と実行は未承認。

この batch で行ったこと: code と文書の静的な読解、Web 上の Node.js 公式文書の確認、Policy 差分の作成と、`git archive HEAD` で作った
一時 repository での Policy 試験。Runner・Lima・VM・生成した Candidate・参照の program は一度も実行していない。

| file | 内容 | SHA-256 |
|---|---|---|
| `README.md` | この報告 | — |
| `runner-integration-code-only.patch` | Stage 2A の正確な差分（5 file） | `db42d8b35f69b628dea621d15b7b44bab86664ebba09fbb13cf6c54329aff3f9` |
| `proposed-prep-policy.json` | 適用後の `prep-policy.json`（patch の結果と byte 一致を確認済み） | `56a60efd573a201e74aae7e0046ff5e70737bd542c9c44e727471889c2963451` |

用語: 「G-xx」は統合の gap、「H-xx」は人間の判断、「S2A-WPn」は実装の作業単位。

## 0000000000. Stage 2B Policy r9 の Human 承認の手順（2026-11-10、r8 の設計は ACCEPTED）

有効化の手順を通し稽古したところ、r8 のままでは有効化の後に 2 件の試験が失敗した（live を Stage 2A と前提していた）。試験だけを
直して r9 にした（basis `6189dfd`、entry-admission の pin）。Policy の内容は r8 と同じ。未適用、placeholder あり。何も実行していない。

| file | 内容 | SHA-256 |
|---|---|---|
| `stage2b-r9-human-approval-procedure.md` | 三つの置き換え、SHA-256 の照合、有効化、rollback の正確な command と期待値 | — |
| `proposed-prep-policy.stage2b.r9.json` | Stage 2B Policy 案 r9（承認待ち） | `b7746389168f62fc508da12fc2066b4034c09bfd0cec0efa2cd5d758bf218916` |
| `runtime-validation-one-vm.r9.patch` | Stage 2B の差分 r9（5 file） | `cb3c5c728db4a4fdbb1f96dee151bd66b4f3abd0ff7a63656b0a324d9662e0c7` |

## 000000000. Stage 2B r7 Final Security Closure（2026-11-10、P0-1 / P0-2 は ACCEPTED）

P0（Policy identity を署名済みの eim-v2 と内容の digest に束縛）と P1（VM 構成を preflight から VM 作成まで束縛）を実装した。
code は `139a81a`。r8 は承認の placeholder を残し、未適用。r7 は履歴。何も実行していない。

| file | 内容 | SHA-256 |
|---|---|---|
| `stage2b-r7-security-closure.md` | P0 / P1 の設計、循環の回避、試験、r8 の差分、残る Human Gate | — |
| `proposed-prep-policy.stage2b.r8.json` | Stage 2B Policy 案 r8（承認待ち） | `24a04587a9ec56a812c2e03095471a8eaa17504f8b96286715b6451774eb596d` |
| `runtime-validation-one-vm.r8.patch` | Stage 2B の差分 r8（5 file） | `d49ce6e3afa02628632a116d2bac74f02d51fd300c2a3dc22445a8f871276ad6` |

## 00000000. Stage 2B r6 Independent GitHub Audit の対応（2026-11-10、r6 は CONDITIONAL ACCEPT）

P0-1（verifier が発行した readiness evidence だけを信頼する）と P0-2（実行前の readiness と実行後の acceptance を分ける）を実装した。
code は `ac17d5b`。r7 は承認の placeholder を残し、未適用。r6 は履歴。何も実行していない。

| file | 内容 | SHA-256 |
|---|---|---|
| `stage2b-r6-audit-closure.md` | P0-1 / P0-2 の設計、verifier、試験、r7 の差分、残る Human Gate | — |
| `proposed-prep-policy.stage2b.r7.json` | Stage 2B Policy 案 r7（承認待ち） | `efa515d95fbd0544a2d0d7a8410b31b9c198a0493f012af82f7bafdba2bdf7c8` |
| `runtime-validation-one-vm.r7.patch` | Stage 2B の差分 r7（5 file） | `6b03df5cb346a6da12c11729e5a8509da99e19533f031c6f32ddf152a4b6ffd0` |

## 0000000. Stage 2B Policy final package（2026-11-10、決定 STAGE2B-R5-DESIGN-20261110-01＝設計の承認だけ）

code は `921f72e`（必須の entry admission）。r6 は承認の placeholder を残し、未適用。r1〜r5 は履歴。何も実行していない。

| file | 内容 | SHA-256 |
|---|---|---|
| `decisions/STAGE2B-R5-DESIGN-20261110-01.md` | 設計の承認の記録（Policy の authorization ではない） | — |
| `stage2b-policy-final-package.md` | 24の例外と強制、admission、検証、GitHub review の準備 | — |
| `proposed-prep-policy.stage2b.r6.json` | Stage 2B Policy 案 r6（承認待ち） | `026273b6ee1fccd0ef5fc72f08f3af31cbb709510154f1192324344f5c8558bf` |
| `runtime-validation-one-vm.r6.patch` | Stage 2B の差分 r6（5 file） | `f26ebc8229d97efa416bafcc6592313ba4730c77286e266c9b406aae03faf1e7` |

## 000000. Stage 2B Policy r4 監査指摘の対応（2026-11-09、基点 HEAD `951ea9b`）

code は `9672e99`。r5 は Human の承認の記録が入るまで適用できない（basis が placeholder）。何も実行していない。

| file | 内容 | SHA-256 |
|---|---|---|
| `stage2b-r4-audit-closure.md` | 強制の監査、behavior の試験、basis、nonce の順序、r5 の差分 | — |
| `proposed-prep-policy.stage2b.r5.json` | Stage 2B Policy 案 r5（未適用・承認の記録待ち） | `dbca0edcc56e922d66f48ed3a733876fd198b4b5a69265aaacf7a0990c718373` |
| `runtime-validation-one-vm.r5.patch` | Stage 2B の差分 r5（5 file、未適用） | `031e45cd713d671f3ffe73b787825814335e0c7a33c63442b19c01f1b3720b90` |

## 00000. Stage 2B Final Authorization Package（2026-11-09、基点 HEAD `98dc43d`）

durable な時計の high-water mark（private run registry）を実装。Policy は Stage 2A のまま。code は `6279301`。適用の対象は r4（r1〜r3 は履歴）。何も実行していない。

| file | 内容 | SHA-256 |
|---|---|---|
| `stage2b-final-authorization-package.md` | Human Gate 用の package（差分、権限の変更、時計の設計、試験、手順） | — |
| `proposed-prep-policy.stage2b.r4.json` | Stage 2B Policy 案 r4（未適用） | `3ab24c38dffcb9b40d20001923aa89a4385c6602f608e5f88e65fe738266132f` |
| `runtime-validation-one-vm.r4.patch` | Stage 2B の正確な差分 r4（5 file、未適用） | `fde6e68d0903f2194b9a9176722dbb8ff34933460e0a8d642c7a91a03c675686` |

## 0000. Stage 2B Final Gate Closure（2026-11-09、基点 HEAD `baa99ba`）

HP-03-a: macOS host clock を局所の信頼の前提で使う（attestation は主張しない）。Policy は Stage 2A のまま。code は `d2f823d`。
適用の対象は r3（r1・r2 は履歴）。何も実行していない。

| file | 内容 | SHA-256 |
|---|---|---|
| `stage2b-final-gate-closure.md` | 時計、資源の一貫性、artifact、directory の区分、Policy r3、GO / NO-GO | — |
| `proposed-prep-policy.stage2b.r3.json` | Stage 2B Policy 案 r3（未適用） | `c360106bee61f6dd1e8d3bfa44fd530bd71b96fbbf810943bb4ad1b1f6935fbf` |
| `runtime-validation-one-vm.r3.patch` | Stage 2B の正確な差分 r3（5 file、未適用） | `d6e84747e0098a16fc23563bdafa77bcd1e5c858393186088b513462d9b0c180` |

## 000. Stage 2B Runtime Validation Readiness Closure（2026-11-09、基点 HEAD `5b68679`）

Stage 2A ACCEPTED。H-02 / H-03 / H-04 / H-05 / H-08 は設計として承認（実行の許可ではない）。Policy は Stage 2A のまま。
code は `9358f8e`。何も実行していない。r1 の Policy 案は履歴として残し、適用の対象は r2。

| file | 内容 | SHA-256 |
|---|---|---|
| `stage2b-readiness-closure.md` | WP1〜WP7、実行の境界、人間の前提、手順、rollback、Evidence の要件 | — |
| `proposed-prep-policy.stage2b.r2.json` | Stage 2B Policy 案 r2（未適用） | `6eba1398851fc7b2da125b81d32bcfd25ba980ceb448c8dade26264ab5610b47` |
| `runtime-validation-one-vm.r2.patch` | Stage 2B の正確な差分 r2（5 file、未適用） | `1ae443d61408f3c75b801066433e05948e46cc50f21209186f34d56d580015c6` |

## 00. Stage 2A Final Closure と Stage 2B の準備（2026-11-09、基点 HEAD `e6c45e0`）

H-13 の承認（strace observer を実行しない source として実装）に基づく作業。Policy は Stage 2A のまま。何も実行していない。

| file | 内容 | SHA-256 |
|---|---|---|
| `stage2a-final-closure-report.md` | guest Agent・executor・engagement observer・G-01〜G-19・試験の報告 | — |
| `stage2b-decision-package.md` | H-02 / H-03 / H-04 / H-05 / H-08 の判断材料と Stage 2B Policy 案の説明・検証 | — |
| `proposed-prep-policy.stage2b.json` | Stage 2B Policy 案（未適用） | `b734eb6dad0ef313cfc8de9c7cd4bbb716112759c13ac6fb6a55667104ec9099` |
| `runtime-validation-one-vm.patch` | Stage 2B の正確な差分（5 file、未適用） | `700c2fef0fafdee3d1e8317a97a3f67dd4871ec4b6af4d8c87e6fa1a00d52c99` |

## 0. Stage 2A の有効化の記録（2026-11-09、基点 HEAD `a47ec50`）

人間の判断: Stage 2A（code only）を条件付きで承認。H-06（Measured Verification は Stage 3）、H-09（network なしで合成の依存 tree を作る）、
H-10（guest の `node_modules` に read-only で置く）、H-16（basis を `a47ec50` に更新）を承認。H-11・H-12・H-14・H-15 は未決。
実行（guest・Candidate・参照・Lima・Runner）の許可ではない。

| file | 内容 | SHA-256 |
|---|---|---|
| `runner-integration-code-only.patch` | 最初の提案（変更していない） | `db42d8b35f69b628dea621d15b7b44bab86664ebba09fbb13cf6c54329aff3f9` |
| `proposed-prep-policy.json` | 最初の提案の Policy（変更していない） | `56a60efd573a201e74aae7e0046ff5e70737bd542c9c44e727471889c2963451` |
| `runner-integration-code-only.r2.patch` | 有効化した差分（5 file） | `5928775723623c5e75495c87ad5ae01fd991738348c44a704e3b89c2efde3a01` |
| `proposed-prep-policy.r2.json` | 有効化した Policy（live の `prep-policy.json` と byte 一致を試験で検査） | `b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b` |

- 最初の patch は `a47ec50` に clean に当たり、結果は最初の提案 Policy と byte 一致した。
- rev2 で変えたのは basis だけ: `stage1ImplementationCommit: 3c445ad…` → `stage2ProposalCommit: a47ec50f7fea20e3a00c570c37ca898fade7c548`（key 名も basis の意味に合わせた）。
  試験は、最初の提案の basis（丸ごと、混ぜたもの、commit だけ）を拒否する。live と比べる提案 artifact は `proposed-prep-policy.r2.json`。
- 範囲は最初の提案と同じ: Allowed 20、Denied 104（先頭94件は Stage 1 と同じ順、10件追加）、例外7件、実行系の名前の Allowed なし、
  実行系の denied 23件に例外なし。
- 検証（作業 tree、Node v26.8.1）: `check.mjs` 95 OK、`ci.mjs` OK（check.test 130 pass、42.1 s。一時 repository では 33.8〜34.1 s）、
  b2-entry 155 pass、`npm test` exit 0（804＋371＋52）、typecheck OK、`git diff --check` OK。
- 負の試験（一時 repository）: B2 の実行の定数5つを `true` にする、信頼鍵を1つ足す → それぞれ fail 1。Allowed への実行の追加、例外の paths の拡大、
  例外への実行の追加、denied の削除、旧 basis、例外の削除、最初の提案の Policy → `check.mjs` exit 1。対照は pass。
- Rollback（一時 repository）: rev2 を `git apply -R` すると、`prep-policy.json`・checker・試験は `a47ec50` と byte 一致し、凍結 fixture は消え、
  Stage 1 の Policy で `check.mjs` と current state の試験が通る。

---

## 1. Stage 1 の統合準備度

**判定: 実行には NOT_READY。Stage 2A（code only）の入力としては READY。**

Stage 1 の Candidate artifact は、完全性・再現性・構造の独立性を静的に確立している。一方、静的な読解で、そのままでは
Runner で実行も評価もできない点が7つ見つかった。どれも実行せずに code と設計の照合で確かめた。

| ID | gap | 根拠（読んだ箇所） | 結果 |
|---|---|---|---|
| G-01 | Contract の `engagementObservations[].methodId` が `method-synthetic-fixture` | `runner-controller/src/method-consistency.ts:18,69`（`node-external-file-access-trace/v1` だけを受け付ける） | VM を作る前の Admission で `ENGAGEMENT_METHOD_MISMATCH` |
| G-02 | Contract の `extractorId` が `extractor-exception-presence` などの架空の値 | design.md §9.1（閉じた registry は4つだけ） | extractor を選べない |
| G-03 | Candidate の stdout が `{"scenarioId":…,"observations":{…}}` | design.md §9.1 `stdout-json/v1`（top-level の key が observableId） | 3つの観測が全て `missing` になる |
| G-04 | Candidate が scenario 入力を自分の tree から読み、argv に scenarioId を取る | design.md §9.3（Task A の契約に起動方法の項目が無い） | Runner に起動の仕様（argv・入力の置き場）が無い |
| G-05 | 依存 pin の digest が Stage 1 独自の `phantom-repro/synthetic-package/v1` | design.md §8.2（`targetArtifactDigest = sha256(JCS(TargetArtifactManifest))`） | RunRecord の `environment.targetDependencies` と一致しない |
| G-06 | 合成参照に実行の入口が無い（`tallyBag` を export するだけ） | `fixtures/reference/.../consumer/trick-or-treat-tally.js` | R0 / R1 を実行できない |
| G-07 | candy-counter と利用側に `package.json` が無い（`.js` に ESM 構文） | Node.js の syntax detection の規則（§2.4） | module 形式の判定が実行環境に依存する。実行せずには確定できない |

Stage 1 の再現性の値（golden の SHA-256）は、G-02〜G-07 の修正で変わる。修正は generator の版を 1.1.0 に上げ、新しい
golden として review する（S2A-WP2）。

## 2. Candidate の runtime 依存の分析（WP1）

### 2.1 必要な runtime file

| 区分 | file | 出所 | VM 内の置き場（案） |
|---|---|---|---|
| Candidate | `package.json`、`src/phantom-tally.mjs`、`scenarios/*.json` | Stage 1 artifact（manifest の SHA-256 で照合） | `/phantom/app`（試行ごとの execution copy） |
| 対象依存 | candy-counter 1.0.0（P0）または 1.1.0（P1）の `index.js`（と H-12 で足す `package.json`） | 合成参照 fixture の library（target dependency） | `/phantom/node_modules/candy-counter`（read-only、H-10） |
| runtime | Node.js 26.13.0 linux-arm64 | 承認済み pin（`runtime-pin.ts`、`VERIFIED_OFFLINE`） | guest の固定 path（Runner Agent が展開、unit から read-only） |
| 組み込み module | `node:fs`、`node:url` | Node.js | — |
| 入力（H-11 の推奨） | scenario 入力 | 契約側（request の `scenarioInputs`、digest で参照に結び付け済み） | `/phantom/in/scenario.json`（read-only） |

Candidate が import するのはこれだけで、他の file・network・環境変数は使わない（Stage 1 の静的検査で確認済み。
import は `node:fs`・`node:url`・`candy-counter` の3つ）。

### 2.2 VM 内での依存の解決

- ESM は `NODE_PATH` を使わない。bare specifier は、import する file の directory から親へ向かって `node_modules` を探す
  （[Node.js ESM](https://nodejs.org/api/esm.html)）。
- design.md §4.1 の `/phantom/deps` に置くと、`/phantom/app/src/phantom-tally.mjs` からは見つからない。
- 解決の方法は H-10 で決める。推奨は `/phantom/node_modules/candy-counter` に read-only で置くこと。親 directory の探索で見つかり、
  symlink・loader hook・Node の flag は要らない。
- candy-counter は架空の package なので、registry からは取れない。design.md §8.1（lockfile と registry だけ）は適用できない。
  fixture から bundle を作る方式（H-09）が要る。

### 2.3 参照 code が Candidate に複製されているか

されていない（静的な根拠）:
- 参照の file と byte 一致の Candidate file は無い。
- 参照と共有する最長の連続: 字句で7 token（公開 factory の import 行）、識別子を正規化して14 token。拒否の窓は24 token。
- generator に渡した spec に参照の source 行は無い（試験で確認）。

注意: P セルの VM には candy-counter の library code が入る。これは参照の「アプリ」（利用側）ではなく、両側が共有する
対象依存で、設計どおり（ChangeSet が置き換える対象）。利用側の code と `reference.json`（期待値）は P セルの VM に入れない。

### 2.4 artifact は自己完結しているか

**していない。** Candidate 単体では実行できない。足りないもの:
1. 対象依存の bundle（H-09、H-10）。
2. 起動の仕様: `node <entry> <入力>`（G-04、H-11）。
3. module 形式: candy-counter の `index.js` は ESM 構文で、近くに `package.json` が無い。Node.js 22.7 以降は syntax detection
   で ESM として読み直すが、公式の release notes は判定の規則として「最も近い親の package.json に type が無い `.js`」を挙げる
   （[Node.js 22.7.0](https://nodejs.org/en/blog/release/v22.7.0)）。`node_modules` の下での扱いと stderr への警告の有無は、
   この batch では確かめていない。fixture に `"type": "module"` の `package.json` を足せば、この判定に依存しない（H-12）。
4. engagement の観測者（G-01、H-13）。

### 2.5 必要な参照の入力と観測

| 必要なもの | 状態 |
|---|---|
| R0 / R1 で実行する参照アプリ（利用側＋入口） | 入口が無い（G-06、H-12） |
| R0 / R1 の依存（candy-counter 1.0.0 / 1.1.0） | fixture にある（G-05、G-07 の修正が要る） |
| scenario 入力 | request にあり、参照の digest に結び付いている |
| 観測の取得方法 | extractorId が架空（G-02） |
| 期待値（`reference.json` の `expectedObservations`） | **観測として使わない**。手で導出した値で、実行の結果ではない。Runner と RunRecord の組立に入れない（新しい denied `expected_observation_substitution`） |

### 2.6 実行しないと確立できないこと

- Node.js 26.13.0 の guest で、`candy-counter` が解決され、ESM として読まれ、警告が stdout を汚さないこと。
- 1.0.0 で包み紙だけの candy が実際に TypeError を出し、count が12で止まること。1.1.0 で13になること。
- Candidate と参照の stdout が `stdout-json/v1` で読めること、試行の間で同じ値になること。
- engagement の trace が candy-counter の file への access を捕えること、tracer が観測値を変えないこと。
- network の遮断、資源の上限、試行の時間、VM の後始末が、この workload で成り立つこと。
- 観測値が手で導出した期待値と一致するか（一致しなくても、それは発見であり、期待値で置き換えない）。

Runtime independence と behavioral equivalence は NOT_PROVEN のまま。

## 3. 既存の Runner の部品と、足りない接続（WP2）

### 3.1 既存の部品（`packages/runner-controller`、全て合成の試験だけで確認、実機は NOT_RUN）

| 部品 | file | 状態 | Stage 2 での扱い |
|---|---|---|---|
| Runner Policy（`FRESH_VM_PER_TRIAL`、並列度1） | `policy.ts` | 実装済み | そのまま使う |
| Run の Admission（時間の見積もり、methodId の照合） | `admission.ts`、`method-consistency.ts` | 実装済み | そのまま使う。Candidate の admission とは別物 |
| 状態機械（13状態）と write-ahead ledger | `state-machine.ts`、`ledger.ts`、`controller-core.ts` | 実装済み | そのまま使う |
| Run Deadline・試行の結果 | `deadline.ts`、`trial-outcome.ts` | 実装済み | そのまま使う |
| Lima の argv（`version`・`list`・`create`・`start`・`delete`） | `lima-command.ts` | 実装済み | `copy`・`shell` が無い（G-11） |
| Lima backend と preflight | `lima-backend.ts`、`lima-host-checks.ts` | 偽 transport だけ | `GuestAgent` interface はあるが実装が無い（G-12） |
| 実 transport・process 監視・OS binding | `async-process-*.ts`、`os-process-binding.ts` | source only、到達不可 | そのまま使う（有効化は Stage 2B） |
| Human Authorization（Ed25519、nonce、結び付け） | `human-authorization.ts` | 常に REFUSED（鍵と時計が無い） | operation が `B2_SMOKE_1VM` 固定（G-14） |
| Execution Gate・Run Permit・Registry・Ownership Journal | `execution-gate.ts`、`run-permit.ts`、`run-registry.ts`、`ownership-journal.ts` | 常に REFUSED | そのまま使う |
| Private ledger store | `private-ledger-store.ts` | 試験の一時 directory だけ | 製品の root は H-04 |
| Node.js runtime pin | `runtime-pin.ts`、`runtime-asset-file.ts` | `VERIFIED_OFFLINE`・`APPROVED_PIN` | そのまま使う |
| Code integrity（Execution Integrity Manifest v2） | `code-integrity.ts` | 実装済み | generator の source が対象外（G-15） |
| Measured Evidence の13条件 | `measured-evidence.ts` | 常に NOT_VERIFIED | Stage 3 まで変えない |
| 1-VM Smoke の入口 | `async-execution-orchestrator.ts`、`smoke-one-vm.ts` | 常に REFUSED。Guest Agent は SMOKE-09 で NOT_RUN | Candidate の run には別の入口が要る（G-16） |
| B1 / B2 Entry の guest 側の隔離（cgroup v2、netns、mount ns、tmpfs、watchdog） | `tools/b1/guest/`、`tools/b2-entry/guest/entry-guest.sh` | 人間が実行した probe の harness（製品ではない） | 製品の Runner Agent の手本にする。そのまま製品にはしない |

### 3.2 CandidateArtifact → RunnerRequest → RunRecord の gap

```
CandidateArtifact（Stage 1）──G-13──▶ CandidateRunRequest ──▶ RunInput（Controller）
  manifest / Candidate / identity          contract・ChangeSet・RuntimeProfile・Runner Policy・runtime pin
        │                                   candidateManifestDigest・referenceSnapshotDigest
        ▼                                                       │
RuntimeBundle（G-09、G-10）                                     ▼
  P: Candidate files ＋ candy-counter(before|after)        Controller（既存）── TrialVmBackend（Lima、既存）
  R: 参照アプリ ＋ candy-counter(before|after)                   │ create / start / delete（既存）
        │                                                       │ copy / shell（G-11、未実装）
        ▼                                                       ▼
guest Runner Agent（G-12、未実装）── 実行単位（netns・cgroup・mount ns、B1 / B2 Entry の手本）
        │ stdout / stderr（上限つき）・exit・trace（G-17、未実装）
        ▼
Extractor registry（G-18、未実装）──▶ RunRecord 組立（G-19、未実装）──▶ Task A validateRunRecord
                                                                     evidenceClass = synthetic（2A）/ measured（Stage 3 だけ）
```

| ID | 足りない接続 | 内容 |
|---|---|---|
| G-08 | Candidate admission → Run Admission の受け渡し | Candidate の `ADMITTED` を、Runner が自分で再検証（再生成）してから使う。保存した admission record は信用しない |
| G-09 | 依存の bundle | fixture から TargetArtifactManifest（design.md §8.2 の規則、permission の正規化）と read-only の tree を作る |
| G-10 | 側ごとの RuntimeBundle | P と R で別の型。P に参照アプリと `reference.json` を入れない。決定的な tar と、その SHA-256 |
| G-11 | Lima の `copy`・`shell` | 閉じた操作に足す。copy は host → guest の固定 path だけ、shell は固定の Agent path と列挙した操作だけ |
| G-12 | guest Runner Agent | B2-P2: 実行単位、資源、network deny、stdout / stderr の上限つき取得、終了の診断 |
| G-13 | CandidateRunRequest の型 | 起動の仕様（entry、argv、入力の置き場）、セルごとの対象 artifact |
| G-14 | Human Authorization の operation | `CANDIDATE_RUN` 系の operation と、manifest digest・Candidate digest・参照 snapshot・contract・ChangeSet への結び付け |
| G-15 | generator の code digest | Execution Integrity Manifest に `packages/candidate-generator/src` を加え、manifest の `codeDigest` と照合する |
| G-16 | Candidate run の入口 | 1-VM Smoke と同じ固定の順序（CONTEXT → AUTHORIZATION → REGISTRY → GATE → …）で、試行数の上限つき |
| G-17 | engagement の観測者 | B2-P3: `strace -f` 系、trace の parser、artifact binding |
| G-18 | extractor registry | design.md §9.1 の4つ |
| G-19 | RunRecord の組立 | design.md §9.3 の対応、ExecutionEvidence、cell ごとの digest binding |

### 3.3 守る性質と、それを担う仕組み

| 性質 | 仕組み（既存 / 新規） |
|---|---|
| Fresh VM per trial | 既存の Runner Policy と ledger の資源 lifecycle。参照と分身は VM を共有しない（design.md §3.1） |
| Network denial | 実行単位の netns ＋ controller 所有の default deny（B1 で確認した方式を Agent に移す）。Lima の `plain: true`。H-13 の tracer 導入でも network を開けない |
| 明示的な実行の認可 | 既存の Ed25519 Human Authorization ＋ G-14 の新しい operation。単一使用の nonce。admission は実行の許可にしない |
| 資源の上限 | 既存の Resource Invariant ＋ H-02 で採用する値。`trialWallHardMax` は 5000 ms まで（既存の制限） |
| Artifact integrity | manifest の SHA-256、Runner による再生成、決定的な tar の SHA-256、guest での再照合（design.md §4.2、TB-ACC-28） |
| Host filesystem の隔離 | mount なし、`copy` は固定の staging directory から固定の guest path だけ（G-11） |
| 秘密の除外 | 環境変数は最初から組み立てる（既存）。staging に入るのは manifest の file と fixture の依存だけ。host の path を guest に持ち込まない（design.md §4.3） |
| Fail-closed | 既存の gate は全て REFUSED が既定。新しい接続も、欠落・不一致・未知の値で止める |

## 4. H1〜H8 と、新しく見つかった判断（WP3）

どれも Kiro は決めない。推奨は判断の材料で、承認ではない。

### H-00（承認済み）
Stage の順番。Measured Verification は Stage 3 になった。

### H-01 参照を VM の中で実行してよいか
- 問い: R0 / R1 のために、合成の参照アプリ（利用側と candy-counter）を VM の中で実行してよいか（現在 `reference_fixture_execution` は denied）。
- 選択肢: (a) 参照専用の fresh VM で実行する。(b) 実行せず、手で導出した期待値を R セルとして使う。(c) R セルを作らない。
- 推奨: (a)。(b) は手で書いた値を実行結果の代わりにすることになるので不可（新しい denied `expected_observation_substitution`）。(c) では A1 / A2 / A3 を評価できない。
- Security: 参照も未信頼の code と同じ境界で動かす。Candidate の VM には入れない。
- 実装への影響: 参照アプリの入口が要る（H-12）。
- 製品の完成への影響: 4セルの比較に必須。
- 必要な認可: Stage 2C の `reference_fixture_execution` の例外（guest の中だけ）。

### H-02 資源上限の既定値（tasks 2.3a）
- 問い: CPU・memory・pids・disk・stdout・stderr・wall の値をどう決めるか。
- 選択肢: (a) EC-03 の候補を採用する（memory 128 / disk 64 は既存の不変条件で拒否される）。(b) Stage 2B で candy-counter と同じ形の決定的な fixture を測定してから決める。(c) 保守的な組み合わせを先に決める（不変条件を満たすもの）。
- 推奨: (b)。2B の測定までは、Policy の値を Human Decision で個別に与え、製品の既定値にしない。wall は 5000 ms 以下（測定済みの上限）。
- Security: 上限の超過は `RESOURCE_LIMIT` / `TIMEOUT` で、挙動の不一致にしない（既存の規則）。
- 実装への影響: 2A は値を持たない code だけ。
- 製品の完成への影響: 実行（2C）の前提。
- 必要な認可: 値の採用は Human Decision。測定は Stage 2B。

### H-03 信頼の起点と時計
- 問い: Human Authorization の Ed25519 公開鍵をどう登録するか。有効期間をどの時計で測るか。
- 選択肢（鍵）: 人間が repository の外で生成し、公開鍵だけを review した commit で `TRUSTED_HUMAN_AUTHORIZATION_KEYS` に加える（唯一の案）。秘密鍵は Kiro・repository・開発 workspace に渡さない。
- 選択肢（時計）: (a) OS の wall clock を、文書にした前提として受け入れる。(b) 人間が検証の時点の時刻を署名して渡す。(c) 有効期間を使わない（不可）。
- 推奨: 鍵は stage ごとに分け、有効期間は短く（例: 24時間）。時計は (a) を前提として明記するか (b)。どちらも限界を記録する。
- Security: 最も影響が大きい判断。誤ると任意の実行が認可される。
- 実装への影響: 2A は変えない（`runner_integration_execution_constant_change` denied）。
- 必要な認可: Stage 2B の `trusted_human_key_enablement`・`trusted_wall_clock_enablement`。

### H-04 private data root
- 問い: ledger・Registry・生の stdout / stderr・staging の置き場。
- 選択肢: (a) repository の外の専用 directory（owner-only 0700、symlink なし）。(b) repository の `.phantom-private/`（B1 で使ったが、design.md §9.5 が repository の中を禁じる）。(c) `/private/tmp` の下（再起動で消える）。
- 推奨: (a)。`LIMA_HOME` は socket path の長さ（104 byte 未満）のために別の短い path（B1 の `/private/tmp/prb…` と同じ型）。
- Security: Kiro はこの directory を読まない。sanitized summary だけを `docs/evidence/` に置く。
- 必要な認可: Stage 2B の `production_private_ledger_write` の例外（その root だけ）。

### H-05 実行者
- 問い: 誰が実行するか。
- 選択肢: (a) 人間が Terminal で実行する（B1・B2 Entry と同じ）。(b) Kiro が実行する（Kiro の Sandbox は VM と network を遮断する）。
- 推奨: (a)。Kiro は runbook と sanitized summary の読み取りだけ。
- 必要な認可: 各実行 gate の Human Decision。

### H-06 Measured Verification を Stage 2 に含めるか
- H-00 で Stage 3 になった。推奨: Stage 2 に含めない（確認だけを求める）。Stage 2 の RunRecord は private ledger に残し、`measured` の発行と Verifier の評価は Stage 3。

### H-07 試行数と VM の扱い
- 問い: 2 scenario × 4 cell × 3 trial（FRESH_VM_PER_TRIAL で VM 24台）を、いつ、どの順で行うか。
- 選択肢: (a) いきなり24台。(b) 段階: 2B で 1台（決定的な fixture、Candidate ではない）、2C-i で 4台（包み紙だけの scenario、4セル各1回）、2C-ii で24台。
- 推奨: (b)。2C-i は contract の試行数を満たさないので Verifier では UNVERIFIED になる。それを想定どおりとして扱う。
- 必要な認可: 各段階の Human Authorization に VM の上限数を書く。

### H-08 guest の Node.js runtime
- 問い: runtime の pin と取得。
- 選択肢: (a) 承認済み pin（26.13.0 linux-arm64、`VERIFIED_OFFLINE`）の、人間が取得済みの archive を使う。(b) 新しく取得する（network、人間）。
- 推奨: (a)。Agent が guest で SHA-256 を照合して展開する（B2 Entry と同じ手順）。
- 必要な認可: Stage 2B の `node_runtime_execution`（guest の中だけ）。

### 新しく見つかった判断（静的な読解から）

| ID | 問い | 選択肢 | 推奨 | Security | 必要な認可 |
|---|---|---|---|---|---|
| H-09 | 架空の依存の materialization | (a) Runner が fixture から bundle と TargetArtifactManifest を作る（network なし）。(b) local registry に publish して §8.1 の経路を使う。(c) Candidate に vendor する | (a)。合成の fixture だけに限る。registry の経路は denied のまま（新しい `registry_dependency_materialization`） | network を使わない。§8.1 からの逸脱を記録する | 2A に code（`fixture_dependency_materialization_code`）、2C で使う |
| H-10 | 依存の置き場と解決 | (a) `/phantom/node_modules/<name>`（read-only）。(b) `/phantom/app/node_modules` へ bind mount。(c) loader の flag・hook | (a)。design.md §4.1 の `/phantom/deps` の名前を改める追補が要る | (c) は in-process で偽装できるので使わない | 設計の追補の承認（2A の前） |
| H-11 | Candidate の入出力の契約 | (a) Runner が `/phantom/in/scenario.json` を read-only で置き、argv で path を渡す。stdout は `stdout-json/v1`。(b) Stage 1 のまま（scenario を Candidate に同梱、argv に scenarioId）で、stdout だけ直す | (a)。参照と分身に同じ byte の入力を Runner が渡せる | 入力は契約の digest で照合する | 2A の `generator_runner_contract_alignment` |
| H-12 | 参照 fixture の補修 | 参照アプリの入口（例: `consumer/run-scenario.js`）と、各 package の `package.json`（`"type": "module"`）を足す。pin を TargetArtifactManifest の digest に替える | 足す。合成であることを明記し、Candidate の template とは別の形で書く（似ていると Candidate が拒否される） | 参照も未信頼として扱う | 2A の `candidate_reference_fixture_authoring` |
| H-13 | engagement の観測を Stage 2 で行うか | (a) 2A で observer の source、2C で実行。(b) Stage 2 では NOT_RUN（`extractor_failed` → Verifier は UNVERIFIED） | (a)。ただし、固定の guest image に `strace` があるかは未確認。無い場合、導入は package の取得（network）になり、別の判断が要る | tracer は unit の cgroup の外、root 所有 | 2A の `engagement_observer_source`、2C で実行 |
| H-14 | Lima の操作を増やすか | `copy`（host → guest、固定 path）と `shell`（固定の Agent path と列挙した操作だけ）を閉じた集合に足す | 足す。文字列の連結なし、引数は検査済みの値だけ | `shell` は命令の通り道なので、最も狭く作る | 2A に argv の構築だけ、2B で実行 |
| H-15 | 実行の認可の operation | `B2_SMOKE_1VM` に加えて、`RUNTIME_VALIDATION_1VM`（2B）と `CANDIDATE_RUN`（2C）を別々に作る。payload に manifest digest・Candidate digest・参照 snapshot・contract・ChangeSet・VM 上限数を入れる | 段階ごとに別の operation。単一使用 | 1つの署名で複数の段階を許さない | 2A に schema だけ（検証は REFUSED のまま） |
| H-16 | Stage 2A Policy の basis | (a) `3c445ad`（Stage 1 の実装）。(b) この提案を含む commit | どちらでもよい。(b) にする場合は Stage 1 と同じく patch を作り直す | — | 2A の承認 |

## 5. Stage 2 の実装の構成

### 5.1 module（案。全て `packages/runner-controller/src/candidate/` の下、既存の file は最小の変更）

| module | 内容 | WP |
|---|---|---|
| `run-request.ts` | `CandidateRunRequest`（cell ごとの対象 artifact、起動の仕様、入力の digest）、閉じた schema | S2A-WP1 |
| `artifact-handoff.ts` | Stage 1 の公開 API で artifact を読み、再生成で admission をやり直し、generator の code digest を照合（G-08、G-15） | S2A-WP3 |
| `fixture-materialization.ts` | fixture の package から TargetArtifactManifest（§8.2）と read-only の tree（G-09） | S2A-WP4 |
| `runtime-bundle.ts` | 側ごとの bundle（P: Candidate＋依存、R: 参照アプリ＋依存）、決定的な tar と SHA-256（G-10） | S2A-WP3 |
| `lima-command.ts`（既存に追加） | `copy`・`shell` の argv（G-11）。実行はしない | S2A-WP5 |
| `guest/agent-*.ts`・guest script（source） | Runner Agent（G-12）。B2 Entry の guest script を手本に、製品として書き直す | S2A-WP5 |
| `engagement-trace.ts` | trace の parser と binding（G-17） | S2A-WP6 |
| `extractors.ts` | 閉じた registry（G-18） | S2A-WP7 |
| `run-record.ts` | RunRecord と ExecutionEvidence の組立（G-19）。2A では `synthetic` だけ | S2A-WP7 |
| `human-authorization.ts`（既存に追加） | 新しい operation の payload の schema（G-14）。検証は REFUSED のまま | S2A-WP8 |
| `candidate-run-orchestrator.ts` | Candidate run の固定の順序（G-16）。製品の入口は常に REFUSED。偽 backend で端から端まで | S2A-WP9 |

`packages/candidate-generator`: generator 1.1.0（G-02〜G-04 の修正、H-11）、fixture の補修（G-05〜G-07、H-12）、
private な識別子の重なりの検査（§11.3）。

### 5.2 依存の方向
`candidate-generator` → `verifier-core`（既存）。`runner-controller` → `verifier-core`（既存）、`runner-controller` →
`candidate-generator/src/index.ts`（新規、相対 path、依存の追加なし）。`candidate-generator` は `runner-controller` を import しない。

## 6. Policy の提案（WP4）

4つの段階を、別々の Policy migration にする。1つの許可に束ねない。この batch で正確な差分を作ったのは A だけ。
B・C・D は A の実装と review の後に、その時点の code に合わせて作る。

### A. `CORE_RUNNER_INTEGRATION_CODE_ONLY`（差分あり、未適用）

- phase `core-runner-integration-code-only`、basis `{stage1ImplementationCommit: 3c445ad…, authorizedBy: human, date: 2026-11-09}`（H-16）。
- Allowed 20件:
  - 移行: `authorization_policy_migration`、`previous_policy_freezing`
  - code: `runner_integration_contract_types`、`candidate_artifact_handoff`、`candidate_runtime_bundle_assembly`、`fixture_dependency_materialization_code`、
    `lima_copy_shell_command_construction`、`guest_runner_agent_source`、`engagement_observer_source`、`observation_extraction_code`、`runrecord_assembly_code`、
    `candidate_run_authorization_schema`、`generator_runner_contract_alignment`、`candidate_reference_fixture_authoring`
  - 試験: `runner_integration_unit_tests`、`generator_test_tempdir_io`、`test_tempdir_ledger_io`
  - 文書: `runner_integration_documentation`、`next_human_gate_proposal_documentation`、`kiro_development_evidence`
- Denied 104件: 現行の94件を同じ順で全て残し、10件を末尾に追加する。

| 追加した denied | 意味 |
|---|---|
| `runner_integration_execution_constant_change` | B2 の実行の定数（下記）と空の信頼鍵の一覧を変えること |
| `guest_agent_execution` | Runner Agent を VM で動かすこと |
| `registry_dependency_materialization` | registry からの依存の取得 |
| `measured_runrecord_emission` | `evidenceClass: measured` の RunRecord を作ること |
| `expected_observation_substitution` | 手で導出した期待値を観測として使うこと |
| `reference_snapshot_in_candidate_vm` | 参照アプリ・`reference.json` を Candidate の VM に入れること |
| `candidate_run_authorization_enablement` | 新しい operation の認可を検証可能にすること |
| `isolated_runtime_validation_execution` | B の実行 |
| `real_candidate_execution` | C の実行 |
| `measured_evidence_issuance` | D の発行 |

- 例外7件（完全一致だけ受け付ける）:

| denied | 許すもの | paths |
|---|---|---|
| `candidate_generator` | `generator_runner_contract_alignment`、`candidate_reference_fixture_authoring`、`generator_test_tempdir_io` | `packages/candidate-generator/**` |
| `runner_agent` | `guest_runner_agent_source` | `packages/runner-controller/**` |
| `engagement_extractor_implementation` | `engagement_observer_source` | 同上 |
| `observation_extractor_registry_implementation` | `observation_extraction_code` | 同上 |
| `runrecord_full_acquisition` | `runrecord_assembly_code`（`synthetic` だけ） | 同上 |
| `dependency_materialization_pipeline` | `fixture_dependency_materialization_code` | 同上 |
| `runner_controller_integration` | `runner_integration_contract_types`、`candidate_artifact_handoff`、`candidate_runtime_bundle_assembly`、`lima_copy_shell_command_construction`、`candidate_run_authorization_schema`、`runner_integration_unit_tests`、`test_tempdir_ledger_io` | 同上 |

- 例外を付けないもの: `child_process_spawn`、`lima_invocation`、`real_lima_transport_execution`、`vm_lifecycle_execution`、`guest_execution`、
  `network_access`、`node_runtime_execution`、`one_vm_smoke_execution`、`real_execution_gate_enablement`、`generated_candidate_execution`、
  `reference_fixture_execution`、`measured_*`、`production_private_ledger_write`、`trusted_human_key_enablement`、`trusted_wall_clock_enablement`、
  `task_a_verifier_or_contract_change`、`sharing`、`git_push`、`pr_merge`、`dependency_addition`、`package_lock_change`、`apps_studio_change`、
  `ci_workflow_change`、root の script の変更（Stage 1 の script の例外は引き継がない。script は Stage 1 の後の値に固定）。
- 変えない B2 の実行の定数（試験で検査）: `REAL_EXECUTION_ENABLED`、`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED`、`TRUSTED_WALL_CLOCK_AVAILABLE`、
  `PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`、`PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED`（全て `false`）、`TRUSTED_HUMAN_AUTHORIZATION_KEYS`（空）。
- Stage 1 の Allowed は引き継がない。generator の変更は `candidate_generator` の例外の3項目だけ。

差分の内容（`runner-integration-code-only.patch`、5 file）:
- `prep-policy.json`: 上の値。
- `tools/prep/check.mjs`: `RUNNER_INTEGRATION_CODE_ONLY_AUTHORIZATION` を追加し、live の phase を置き換える。`CORE_GENERATOR_CODE_ONLY_AUTHORIZATION` を
  `RETIRED_AUTHORIZATIONS_BY_PHASE` へ移す。照合の関数は変えない。検査項目数（95）も変わらない。
- `tools/prep/fixtures/core-generator-code-only-prep-policy.json`: 現行の `prep-policy.json` と byte 一致（SHA-256 `597508ec87cd64985ee02699b0ad444432ba0782fc6da191b09ebdf8a465b3bf`）。
- `tools/prep/check.test.mjs`: 6件の追加と既存の更新（§7.1）。
- `tools/b2-entry/test/authorization-migration.test.mjs`: live の期待値だけ。

検証（一時 repository、`git archive HEAD` ＋ patch、2026-11-09、Node v26.8.1）:

| コマンド | 終了コード | 結果 |
|---|---|---|
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95` |
| `node --test tools/prep/check.test.mjs` | 0 | 130 pass / 0 fail、38.0 s |
| `node tools/prep/ci.mjs` | 0 | `PREP_CI_ENTRY_OK`、33.8 s（上限60 s） |
| `node --test tools/b2-entry/test/` | 0 | 155 pass |
| 提案 artifact との byte 一致の試験（docs を置いた状態） | 0 | pass。中身を `{}` に替えると fail |
| 別の一時 repository へ `git apply` | 0 | 検証した5 file と byte 一致、`prep-policy.json` は `proposed-prep-policy.json` と byte 一致 |
| 作業 tree へ `git apply --check` | 0 | OK（適用はしていない） |

境界の負の試験（一時 repository に違反を1つずつ置いた）:

| 置いた違反 | 結果 |
|---|---|
| `REAL_EXECUTION_ENABLED = true` | Runner Integration の試験 fail 1 |
| `TRUSTED_WALL_CLOCK_AVAILABLE = true` | fail 1 |
| root `test` script の拡大 | fail 1 |
| Allowed への `real_candidate_execution` の追加 | `check.mjs` exit 1（`preparation_scope_changed`） |
| `runner_controller_integration` の paths を `packages/**` へ | `check.mjs` exit 1 |
| 凍結した Stage 1 Policy を live に戻す | `check.mjs` exit 1 |
| 対照: 違反なし | fail 0 / exit 0 |

### B. `CORE_RUNNER_RUNTIME_VALIDATION_ONE_VM`（Stage 2B、差分は未作成）
目的: Candidate ではなく、決定的な合成の workload（例: 固定の出力を返す小さな module）で、Runner Agent・実行単位・network deny・
資源の上限・stdout の取得・後始末を、VM 1台で人間が確かめる。

| 必要な例外（案） | 範囲 |
|---|---|
| `trusted_human_key_enablement`、`trusted_wall_clock_enablement` | H-03 で決めた鍵と時計だけ |
| `real_execution_gate_enablement`、`runner_integration_execution_constant_change` | `RUNTIME_VALIDATION_1VM` の operation だけ |
| `child_process_spawn` | 既存の OS binding が `limactl` を固定 argv で起動することだけ |
| `lima_invocation`、`real_lima_transport_execution`、`vm_lifecycle_execution` | Lima 2.2.1 vz、VM 1台 |
| `guest_execution`、`guest_agent_execution`、`node_runtime_execution` | guest の中、承認済み pin、決定的な workload だけ |
| `production_private_ledger_write` | H-04 の root だけ |
| `isolated_runtime_validation_execution` | 上の全てを束ねる名前（人間が Terminal で実行） |

denied のまま: `generated_candidate_execution`、`reference_fixture_execution`、`network_access`、`measured_*`、`real_candidate_execution`。

### C. `CORE_CANDIDATE_EXECUTION`（Stage 2C、差分は未作成）
B に加えて:

| 必要な例外（案） | 範囲 |
|---|---|
| `generated_candidate_execution`、`real_candidate_execution` | guest の中だけ。ADMITTED で、manifest digest が Human Authorization と一致する Candidate だけ |
| `reference_fixture_execution` | H-01 が承認された場合、参照専用の VM の中だけ |
| `dependency_materialization_pipeline` | fixture の bundle を VM へ渡すことだけ（registry なし） |
| `runrecord_full_acquisition` | private ledger だけ。`evidenceClass` は `synthetic` 以外を出さない（measured は D） |

段階: 2C-i（VM 4台）、2C-ii（VM 24台）（H-07）。

### D. Measured Evidence の発行（Stage 3）
`measured_evidence_generation_or_change`、`measured_runrecord_emission`、`measured_evidence_issuance`、`measured_verification_enablement`、
`real_os_verified_evidence_generation`。Measured Evidence の13条件（既存）を全て満たした run だけ。Stage 2 では扱わない。

## 7. 負の試験の戦略

### 7.1 Policy（patch に含めた、6件の追加）
- 範囲: 94件を順番どおり残すこと、10件の追加、例外7件の範囲と paths、例外に属さない Allowed は移行と文書だけ、Allowed に実行系の名前が無いこと。
- 完全一致: 全 Allowed・全 Denied の1件ずつの削除、例外の削除・重複・付け替え・拡大（5種の paths）、Studio の process 例外や Stage 1 の例外の持ち込み、
  scope・phase・basis の変更、和集合を、全て拒否する。代表9件は file を使う `checkPreparation` まで通す。
- live の静的検査: B2 の実行の定数6つが変わっていない、script・lockfile・`verify.yml` が変わっていない、live の Policy が提案 artifact と byte 一致。
- 退役: Stage 1 の凍結 fixture の SHA-256、退役した記録との完全一致、再有効化の拒否（そのまま、byte 一致の fixture、拡大、和集合）。
- Stage 1 の試験は、退役した記録を builder（`cgb`）で作って検査する形に変えた。generator の静的境界の走査は 2A の間も有効。

### 7.2 実装（S2A の各 WP に入れる）

| 層 | 拒否を確かめる入力 |
|---|---|
| handoff | 改ざんした file・manifest・Candidate、保存した admission record だけ（再生成なし）、generator code digest の不一致、manifest digest が認可と違う |
| bundle | manifest に無い file、symlink、`..`、参照アプリ・`reference.json` の混入（P 側）、期待値の混入、permission の正規化の違反、決定的でない順序 |
| materialization | fixture の改ざん、digest の不一致、registry・lockfile の経路（静的に存在しないこと）、script の存在 |
| Lima argv | guest の固定 path の外への copy、guest → host の copy、列挙外の shell 操作、引数の注入文字、環境変数の継承 |
| Agent source | cgroup・netns・mount ns が作れないときに弱い隔離へ落ちないこと（偽の事実で）、network deny を省けないこと |
| extractor | JSON でない stdout、切り詰め、重複 key、BOM、NaN・-0、余分な log byte、上限超過 |
| RunRecord | `measured` を作れない、セルの種別と違う digest、Task A `validateRunRecord` を通らない記録、期待値の注入 |
| 認可 | 新しい operation も製品では REFUSED、nonce の再利用、payload の digest の不一致、別 operation の署名の流用 |
| 端から端（偽 backend） | 合成の transport で作った RunRecord を Verifier が measured PASS にしない、製品の入口は常に REFUSED |
| 静的境界 | `node:child_process` の import が `os-process-binding.ts` だけ、`candidate-generator` が `runner-controller` を import しない、generator の境界走査 |

実行を伴う受入（B2P-ACC-11〜19、31〜37、41〜47 など）は、2B・2C で人間が実行するまで NOT_RUN。

## 8. Rollback

- 有効化の commit の前: `git checkout -- prep-policy.json tools/prep/check.mjs tools/prep/check.test.mjs tools/b2-entry/test/authorization-migration.test.mjs`
  と `tools/prep/fixtures/core-generator-code-only-prep-policy.json` の削除。
- 有効化の commit の後: その commit を `git revert`。`CORE_GENERATOR_CODE_ONLY` が live に戻る。
  - 2A の実装 commit がある場合は、先にそれを revert する。Stage 1 の checker は `runner-controller` を走査しないが、generator の変更は
    Stage 1 の境界走査と golden の試験で検査される。
- 凍結した記録は削除しない。
- B・C の後の rollback: Human Authorization の鍵の失効（`REVOKED_KEY_IDS`）、実行の定数を `false` に戻す commit、private data root の
  ledger の回収（`recoverRunAsync`、`recovery_required` を解消してから閉じる）。手順は B・C の提案で書く。

## 9. 実装の作業単位（Stage 2A、code only）

| WP | 内容 | 主な受入 |
|---|---|---|
| S2A-WP1 | `CandidateRunRequest` と起動の仕様（H-11） | 閉じた schema、未知の値の拒否 |
| S2A-WP2 | generator 1.1.0: stdout-json/v1、Runner が渡す入力、extractorId と methodId、fixture の補修（package.json、参照アプリの入口、TargetArtifactManifest の pin）、識別子の重なりの検査 | 新しい golden、Stage 1 の試験の更新、静的境界 |
| S2A-WP3 | artifact handoff と側ごとの bundle | §7.2 handoff・bundle |
| S2A-WP4 | fixture の materialization（H-09） | §7.2 materialization |
| S2A-WP5 | Lima `copy`・`shell` の argv（H-14）と Runner Agent の source（G-12） | §7.2 Lima argv・Agent |
| S2A-WP6 | engagement の trace parser（H-13） | B2P-ACC-32〜34・37 の U 層 |
| S2A-WP7 | extractor registry と RunRecord の組立 | B2P-ACC-41〜45 の U・I 層 |
| S2A-WP8 | 認可の operation の schema（H-15） | 製品では REFUSED |
| S2A-WP9 | Candidate run の orchestrator（偽 backend で端から端まで） | 製品の入口は REFUSED、synthetic の記録だけ |

その後: Stage 2B（runtime の検証、VM 1台、人間）、Stage 2C-i / 2C-ii（Candidate と参照の実行、人間）、Stage 3（measured）。

## 10. 承認が必要な Human Gate（正確な内容）

**Gate: `STAGE_2A_RUNNER_INTEGRATION_CODE_ONLY`**

承認を求めるもの:
1. Policy migration A の適用: `runner-integration-code-only.patch`（SHA-256 `db42d8b3…aff3f9`）と `proposed-prep-policy.json`（SHA-256 `56a60efd…963451`）。
2. basis の選択（H-16）: `3c445ad` のままか、この提案を含む commit にするか。後者なら patch を作り直す。
3. 2A の code の前提になる設計の判断: H-09（fixture の materialization）、H-10（`/phantom/node_modules` と design.md §4.1 の追補）、
   H-11（入出力の契約）、H-12（参照 fixture の補修）、H-14（Lima の `copy`・`shell` を argv の構築だけ足す）、H-15（operation を段階ごとに分ける schema）。
4. H-06 の確認（Measured Verification は Stage 2 に含めない）。

この Gate で承認しないもの（後の Gate で判断する）: H-01、H-02、H-03、H-04、H-05、H-07、H-08、H-13 の実行部分。どの実行も、
B・C・D の別の migration と Human Authorization が要る。

## 11. Stage 1 のリスクを閉じる計画（WP5）

### 11.1 架空の依存の解決
- G-05・G-07・H-09・H-10・H-12 で閉じる。pin は TargetArtifactManifest の digest に揃え、`package.json` で module 形式を固定し、
  `/phantom/node_modules` に read-only で置く。
- 実際に解決されるかは 2B・2C の実行まで NOT_PROVEN。

### 11.2 generator の code digest の信頼
- 現状: 呼び出し側が渡す値で、generator は検証しない。
- 計画（G-15、S2A-WP3）:
  - runner-controller の Execution Integrity Manifest の対象に `packages/candidate-generator/src` を加える。
  - handoff で Stage 1 と同じ `sourceTreeDigest` を repository から計算し、manifest の `codeDigest` と照合する。
  - 人間が署名する認可の `auditedCodeDigest` が generator の code も覆うようにする。
- 注意: Execution Integrity Manifest の digest の意味が変わる。B2 の既存の試験と文書を同じ変更で更新する。Verifier の契約は変えない。

### 11.3 token による独立性の検査の限界
- 変えないこと: 構造の独立性は静的な主張にとどめる。挙動の一致は独立性を示さない。
- 足すもの（契約と両立する。generator 側だけの変更）:
  - (a) private な識別子の重なりの検査: 参照の非公開の識別子（export されない名前）と Candidate の識別子の共通部分は、interaction spec の名前だけ。
  - (b) Stage 2C の前に、人間が生成された entry module（約1.7 KB）を読む review を Gate の条件に入れる。
- 残る限界: 同じ意味の書き直しは検出できない。

### 11.4 artifact のすり替え
- 認可の payload に manifest digest と Candidate digest を入れる（H-15）。
- handoff で再生成して照合する（保存した admission を信用しない）。
- staging は manifest digest で content-addressed にする。
- 決定的な tar の SHA-256 を guest で照合し、展開後に manifest と再照合する（design.md §4.2）。
- 実行の後の binding（既存の `bindPostRunCore`）に Candidate digest を加える。

### 11.5 参照と Candidate の分離
- 型で分ける: P 側の bundle は `CandidateArtifact` と依存 bundle からしか作れない。R 側は参照アプリの snapshot からしか作れない。
- VM を分ける: FRESH_VM_PER_TRIAL、側を混ぜない。
- `reference.json`（期待値）はどの VM にも渡さず、RunRecord の組立は extractor の出力だけを受け取る。
- 参照アプリの snapshot digest は design.md §4.2 の規則で別に作る。Stage 1 の snapshot digest（参照 directory 全体）は、generator の入力の
  identity（`ProjectRequest.inputSnapshotDigest`）として残す。Task A の契約は変えない。
- 負の試験は §7.2 の bundle の行。
