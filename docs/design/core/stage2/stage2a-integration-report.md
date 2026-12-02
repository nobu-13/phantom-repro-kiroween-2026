# Stage 2A Contract Closure & Runner Integration 報告

状態: Stage 2A（code only）の契約は閉じた。runtime の実行は未承認のまま。Runner・Lima・VM・guest・Candidate・参照の
program は一度も実行していない。REAL_OS の検証も runtime の隔離の成功も主張しない。
作成: 2026-11-09。Policy は `CORE_RUNNER_INTEGRATION_CODE_ONLY` のまま（`prep-policy.json` SHA-256 `b05b5b31…`、変更なし）。

## 1. HEAD

- 開始: `80c6843`
- 終了: この表を記入した commit（`97a3c44` の次の訂正 commit。`git log` を参照）

| SHA | 内容 |
|---|---|
| `b0952d9` | generator 1.1.0（H-11）と参照の補修（H-12） |
| `23cd017` | runner-controller の契約の完成（H-11・H-14・H-15・eim-v3） |
| `5588f44` | この報告 |

## 2. WP ごとの実装

| WP | 実装 | 場所 |
|---|---|---|
| WP1 H-11 | generator 1.1.0。Candidate は scenario を同梱しない。`node <entry> <scenario.json>` の引数1つを受け取り、64 KiB・256 item・UTF-8・object の配列を検査し、stdout に `stdout-json/v1`（top-level の key が observableId）を1行だけ書く。診断は stderr、終了 code 64 / 65。static policy に `process.stderr` を足した（SHA-256 `faf27887…`）。contract の extractorId を `stdout-json/v1` に替え、他の extractor は `unsupported_extractor` で拒否 | `candidate-generator/src/deterministic-generator.ts`・`input.ts` |
| WP1（Runner 側） | 固定の invocation（argv 3要素、cwd、環境変数の allowlist、shell の文字なし）と、Runner が置く scenario file（canonical JSON、digest を参照に結び付け、両側で同じ byte） | `runner-controller/src/candidate-invocation.ts` |
| WP2 H-12 | 参照の入口 `consumer/run-scenario.js`、3つの `package.json`（`"type": "module"`）、pin を TargetArtifactManifest の digest へ。`reference.json` に `fixturePackageDigest`・`runEntry` を足し、loader が package.json と pin を検査。contract・ChangeSet・ProjectRequest を再 seal | `candidate-generator/fixtures/**`、`src/reference.ts` |
| WP3 H-14 | Lima `copy-in`（host → guest、両端は固定の root）と `agent`（`shell --workdir / <vm> sudo -n <固定の Agent> <列挙した操作> <staged request>`）の argv。CLI の path と環境変数は既存の `buildLimaCommand` で検査。Agent の protocol（request・厳密な response の parser・終了の分類・後始末） | `candidate-lima-transfer.ts`・`candidate-guest-agent.ts` |
| WP4 H-15 | `RUNTIME_VALIDATION_1VM` と `CANDIDATE_RUN` の payload schema、Ed25519 の署名の検証の核、本番の検証（常に REFUSED） | `candidate-run-authorization.ts` |
| WP5 G-15 | `eim-v3`（eim-v2 の digest、generator の source と code digest、生成に効く全 fixture の SHA-256）。handoff は v3 を自分で計算し、request と参照の byte を v3 と照合する | `candidate-integrity.ts`、`code-integrity.ts`（読み取りの関数を追加、v2 は不変） |
| WP6 | 参照側の bundle（R0 / R1）と参照アプリの snapshot digest、Candidate run の計画（試行ごとの VM、命令の固定の順序、資源上限の admission）、実行の入口（常に REFUSED）、合成の Agent response からの合成 RunRecord | `candidate-runtime-bundle.ts`・`candidate-run-orchestrator.ts`・`candidate-handoff.ts`・`candidate-run-request.ts` |
| WP7 | 負の試験（§6） | `test/candidate-execution-contracts.test.ts` ほか |
| WP8 | UI-F01 の素材と登録を確認（SHA-256 `2e0effcb…89e53f` 不変）。Studio は変えていない | — |
| 文書 | design.md §4.1 に H-10 の追補（`/phantom/node_modules`） | `.kiro/specs/02-isolated-runner-evidence/design.md` |

## 3. G-01〜G-19 の状態

| ID | 状態 | 根拠（試験） |
|---|---|---|
| G-01 methodId | CLOSED | generator と Runner の互換性の試験 |
| G-02 extractorId | CLOSED | fixture は registry の値。別の値は generator と Runner の両方が拒否 |
| G-03 stdout の形 | CLOSED | entry の出力の行と、その形を extractor が3つとも読む試験（実行なし） |
| G-04 起動の仕様 | CLOSED | invocation の契約と11種の負の試験 |
| G-05 pin | CLOSED | Runner と generator の TargetArtifactManifest digest が一致、pin が違えば handoff が拒否 |
| G-06 参照の入口 | CLOSED（source） | `run-scenario.js`。実行は 2C |
| G-07 package.json | CLOSED | loader が `type`・名前・版・依存を検査、変更を拒否する試験 |
| G-08 handoff | CLOSED | 再 admission、admission record の digest |
| G-09 依存の tree | CLOSED | — |
| G-10 bundle | CLOSED（4セル、計画まで）。転送の実行は 2B | 境界・すり替え・shadowing・snapshot の試験 |
| G-11 Lima copy / shell | CLOSED（argv の構築だけ） | 13種の path の拒否、操作の列挙、引数の閉鎖 |
| G-12 Runner Agent | PARTIAL: protocol・response の parser・終了の分類・後始末は実装。guest で動く Agent の program は未作成（§9） | Agent の試験 |
| G-13 run request | CLOSED（readiness は常に false） | — |
| G-14 認可の operation | CLOSED（schema と検証の核。本番は REFUSED、live の gate には未接続） | 署名・期限・replay・binding の試験 |
| G-15 integrity | CLOSED（eim-v3） | v2 / v3 の試験 |
| G-16 orchestrator | PARTIAL: 計画・命令の順序・上限の admission・REFUSED の入口・合成の record。実行する executor は無い | — |
| G-17 engagement | BLOCKED（H-13） | RunRecord の engagement は `extractor_failed` |
| G-18 extractor registry | CLOSED | — |
| G-19 RunRecord | CLOSED（合成の fact だけ。measured は出せない） | 24件の合成の record が Task A の検証を通る |

## 4. 実装した判断

- H-11 (a): 上の WP1。Runner が `/phantom/in/scenario.json` を置き、argv で渡す。
- H-12: 3つ全て（入口、package.json、TargetArtifactManifest の pin）。
- H-14 (a): `copy-in` と `agent` だけ。`limactl shell` は guest 側の shell に引数を渡すので、全ての引数を shell の意味が無い文字集合に限った。
- H-15: 2つの operation を別の schema にした。1つの署名は1つの operation だけに有効。
- G-15: Candidate 用の `eim-v3`。eim-v2 と B2 Smoke は変えていない。v3 から v2 への fallback は無い。

## 5. eim-v2 / eim-v3

- v3 = `eim-v3:sha256:` + SHA-256(format ＋ canonical JSON {eim-v2 digest、generator code digest、生成 file の一覧と SHA-256})。
- generator の code digest は、Runner が generator と同じ規則で独立に計算する（両者の一致を試験）。呼び出し側や artifact の値は使わない。
- request の byte と参照の全 file は v3 に記録された SHA-256 と一致しなければ handoff が拒否する（差し替えた request・参照の複製を拒否する試験）。
- 版の取り違え: Candidate run で eim-v2 → `integrity_manifest_version_confusion`。RUNTIME_VALIDATION_1VM で eim-v3 → 同じ規則。v1 形式や長さ違いは `integrity_digest_malformed`。
- 合成の repository で: generator の src を変えると v3 だけが変わり v2 は変わらない。fixture を変えると v3 が変わり code digest は変わらない。symlink（file・directory）、src の下の directory、fixture の欠落は拒否。
- B2 の `EXECUTION_INTEGRITY_MANIFEST_FORMAT`・`computeExecutionIntegrityManifest`・`human-authorization.ts` の digest の規則は変えていない。

## 6. 参照と generator の契約の変更（golden の旧値と新値）

| 項目 | 旧（`80c6843`） | 新 | 理由 |
|---|---|---|---|
| generator の版 | 1.0.0 | 1.1.0 | H-11 の template |
| static policy | `99b9478c…` | `faf27887…` | `process.stderr` を許可（診断を stdout から分ける） |
| reference snapshot | `44cefedf…2105ae` | `ad6aa7f5…5ba91b` | package.json 3つと入口を追加 |
| candy-counter 1.0.0 の pin | `32edce1d…`（Stage 1 の listing） | `c1cc468e…`（TargetArtifactManifest） | H-12。旧方式の値は `fixturePackageDigest`（`8407b140…`）として残す |
| candy-counter 1.1.0 の pin | `aa4d3c9b…` | `a0a52f9c…`（listing は `92eca79e…`） | 同上 |
| contract | `ff27bdf1…` | `9b98923f…` | extractorId と pin、再 seal |
| ChangeSet | `de6e6162…` | `048bb04b…` | 両側の pin、再 seal |
| ProjectRequest | `7caab180…` | `a9a3a1e2…` | snapshot、再 seal |
| Candidate の file | 4つ（package.json、entry、scenario 2つ） | 2つ（package.json `792c33e9…` は不変、entry `997dca7b…`） | scenario は Runner が渡す |
| Candidate digest | `900ac0d2…` | `a400e3e5…` | 上の全て |
| 参照との最長の共有 run | 字句 7 / 正規化 14 | 字句 10 / 正規化 15（対 `run-scenario.js`、窓24） | 参照の入口を、Candidate の template と違う形で書いた |

- 参照は引き続き SYNTHETIC と明記し、実行しない。期待値は手で導出した値のまま、測定の主張はしない。
- 参照アプリ（consumer）・依存の package・Candidate の source は、別の bundle、別の型、互いの除外の一覧で分けている。
- 以前の Evidence は置き換えていない（Stage 1 の記録は `docs/design/core/stage1/` のまま）。

## 7. 試験と結果（2026-11-09、Node v26.8.1、macOS arm64）

| コマンド | 終了コード | 結果 |
|---|---|---|
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95` |
| `node tools/prep/ci.mjs` | 0 | check.test 130 pass、36.0 s（上限60 s） |
| `node --test tools/b2-entry/test/` | 0 | 155 pass |
| `npm test` | 0 | node:test 847 pass（runner-controller の Stage 2A 試験 43件を含む）、Vitest 371 pass、candidate-generator 55 pass |
| `npm run typecheck` | 0 | OK |
| `npm run test:b1` | 0 | 107 pass、2 skipped（変更前から） |
| `git diff --check` | 0 | OK |

依頼された負の試験（全て実行なし、fail-closed を確認）:

| 依頼 | 試験 |
|---|---|
| 不正な argv・scenario の path | 13種の invocation、7種の entry、scenario の BOM・非 canonical・不正 UTF-8・非配列・非 object・digest 違い・大きさ・item 数・null |
| 任意の命令の注入 | `$(…)`・`` ` ``・`;`・`|`・空白・改行・VM 名の注入、未知の Agent 操作、request の拡張子、閉じていない引数 |
| 宣言外の依存 | Candidate の inventory、generator の静的検査（既存） |
| 参照と Candidate のすり替え | 参照 file の phantom bundle への混入、Candidate file の reference bundle への混入、bundle の入れ替え（P0 を R0 に）、別 trial の response |
| digest の不一致 | artifact・bundle・snapshot・request・参照の複製・manifest digest・v3 digest |
| manifest の版の取り違え | v2 / v3 の双方向、malformed |
| extractor と観測の schema の不一致 | registry 外の extractorId（generator・Runner・request）、ネストした出力の形 |
| 認可の欠落・偽造 | envelope なし、別の鍵の署名、改ざんした payload、未知の鍵、anchor なし、principal の不一致 |
| 期限切れ・replay | expired、not yet valid、使用済み nonce、24時間を超える有効期間 |
| admission での資源上限の違反 | wall 6000 ms、memory ≤ disk、stream の上限、VM 数・試行数・run budget の超過 |
| 未信頼の stdout と不正な Evidence | 上限超過、byte 数の偽り、切り詰めの偽り、base64 でない、開始なしの出力、余分な field、`PASS` の混入した stdout |
| symlink・path traversal | 生成 tree の file / directory の symlink、staging の `..`、bundle の path |
| runtime の identity の不一致 | 別の版・arch・archive の guest runtime、認可の runtime（版・vmType・trialModel） |

## 8. 無効のままの runtime の操作

- `REAL_EXECUTION_ENABLED`・`LIMA_REAL_TRANSPORT_EXECUTION_AUTHORIZED`・`TRUSTED_WALL_CLOCK_AVAILABLE`・`PRODUCTION_PRIVATE_LEDGER_WRITE_AUTHORIZED`・
  `PRODUCTION_VM_CONFIG_WRITE_AUTHORIZED` は `false`、`TRUSTED_HUMAN_AUTHORIZATION_KEYS` は空（Policy の試験が検査）。
- 新しい定数 `CANDIDATE_OPERATIONS_ENABLED = false`。live の Execution Gate は `B2_SMOKE_1VM` だけ（新しい operation を接続していない）。
- `executeCandidateRun` は常に REFUSED（`trust_anchor_absent`・`trusted_clock_absent`・`operation_not_enabled`・`candidate_run_executor_not_implemented`）。
- 新しい module は package の entry から出していない。transport・process binding・gate・orchestrator・Lima backend を import しない（試験）。
  `lima-command.ts` を使うのは argv を作る2つの module だけ。

## 9. 未決の H-13 と、残る判断・作業

H-13（engagement の観測者）について、決めてほしい問い:
1. Stage 2 で観測者を実装するか。承認済みの意味（HD-B2P-02、b2-p0 B2-P3: `strace -f -q -y`、lineage、TargetArtifactManifest への binding、
   EC-ACC-44・47・48 の parser の規則）に従う。
2. 固定の guest image（Ubuntu 26.04 arm64、B1 の pin）に `strace` が入っているか（未確認）。無い場合、導入は package の取得で network が要る。
   どの経路で入れるか（image の作り直し、別の承認）。
3. それまでの間、engagement を `extractor_failed` のままにした RunRecord（Verifier は UNVERIFIED）を Stage 2C の暫定の結果として受け入れるか。

残る code の作業（新しい判断は要らず、2A の Policy の範囲）:
- G-12: guest で動く Runner Agent の program（B2 Entry の人間実行の guest script を手本に、namespace・cgroup v2・netns の default deny・watchdog・
  上限つきの stdout / stderr を製品として書き直す）。この batch では書いていない。正しさは 2B で実行して初めて確かめられる。
- G-16: 計画を実行する executor（transport・ledger・Registry・Ownership Journal との接続）。2B の Policy migration の対象にする方が安全。

## 10. Stage 2B の準備度

- READY（code）: 契約、bundle、invocation、transfer の argv、Agent の protocol、認可の schema、eim-v3、計画。
- NOT READY: guest の Agent の program（§9）、executor、trust anchor、信頼できる時計、private data root、資源の既定値。
- 2B は Candidate を使わない決定的な workload で、Agent・実行単位・network deny・上限・後始末を VM 1台で確かめる段階（`README.md` §6.B）。

## 11. 隔離の検証（Stage 2B）に最小限必要な権限

人間の判断:
- H-02 資源の値（2B 用の1組。不変条件を満たすもの）、H-03 鍵と時計、H-04 private data root、H-05 人間が Terminal で実行、H-08 runtime の archive。

Policy migration（2A から別の scope へ）で例外が要るもの（完全一致、paths 固定）:

| denied | 範囲 |
|---|---|
| `trusted_human_key_enablement`・`trusted_wall_clock_enablement` | H-03 で決めた公開鍵1つと時計の方式だけ |
| `candidate_run_authorization_enablement` | `RUNTIME_VALIDATION_1VM` だけ（`CANDIDATE_RUN` は不可） |
| `runner_integration_execution_constant_change`・`real_execution_gate_enablement` | `RUNTIME_VALIDATION_1VM` の経路の定数だけ |
| `child_process_spawn` | 既存の OS binding が Lima の CLI を固定 argv で起動することだけ |
| `lima_invocation`・`real_lima_transport_execution`・`vm_lifecycle_execution` | Lima 2.2.1 vz、VM 1台、`copy-in`・`agent` と B2 の5操作だけ |
| `guest_execution`・`guest_agent_execution`・`node_runtime_execution` | guest の中、承認済み pin、決定的な workload だけ |
| `production_private_ledger_write` | H-04 の root だけ |
| `isolated_runtime_validation_execution` | 上をまとめた実行（人間が実行） |

denied のまま: `generated_candidate_execution`・`reference_fixture_execution`・`real_candidate_execution`・`network_access`・`measured_*`・
`measured_evidence_issuance`・`sharing`・`git_push`・`pr_merge`。

## 12. 既知の限界

1. 何も実行していないので、Candidate と参照が guest で動くか、依存が `/phantom/node_modules` から解決されるか、警告が stdout を汚さないかは NOT_PROVEN。
2. guest の Agent の program が無い。protocol は片側（Controller 側）だけを固定した。
3. `limactl shell` が引数をどう guest の shell に渡すかは確かめていない。文字集合の制限は、その挙動に依存しない防御として置いた。
4. 認可の検証の核は test の鍵で動くが、本番の鍵・時計・operation は無効。有効化には別の review が要る。
5. 合成の RunRecord は provenance `claim`・`synthetic`。実行の fact の経路（`runner_recorded`）は 2C で別に review する。
6. 生成器の `readArtifact` と参照の loader は、fixtures と OS の一時 directory だけを読む。製品の private root を使うには、入力 root の review した変更が要る。
7. 参照の scenario item に `null` を含む契約は、Runner の canonical JSON が拒否する（より厳しい）。
8. `ci.mjs` の check.test は 36〜42 s（上限60 s）。
9. engagement が無いので、2C の記録は Verifier で UNVERIFIED になる（H-13）。

## 13. UI-F01

- 素材 `docs/design/references/VerificationFail.png`（SHA-256 `2e0effcb…89e53f`）は変えていない。PASS・Phantom・composite の SHA-256 も不変。
- 登録（`ui-f01-verification-fail-artwork.md`、traceability の行、`studio-integration-backlog.md`）は変えていない。
- UI-F01 と UI-S01 は、Studio を変更できる次の Policy stage まで保留。統合の試験と人間の見た目の受入まで未完了。

## 次の Human Gate

**`STAGE_2B_RUNTIME_VALIDATION_PREPARATION`**: §9 の H-13 の3つの問いと、§11 の人間の判断（H-02・H-03・H-04・H-05・H-08）。
その前に、残る code（guest の Agent の program）を 2A の範囲で書くかどうかの指示があれば、それに従う。
実行の権限（§11 の Policy migration）は、この判断の後に別の承認で扱う。
