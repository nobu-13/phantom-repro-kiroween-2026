# Stage 2A Policy Closure と限定実装の報告

状態: Stage 2A Policy（`CORE_RUNNER_INTEGRATION_CODE_ONLY`）は有効。限定実装は試験済み（code only）。
Runner・Lima・VM・guest・Candidate・参照の program は一度も実行していない。作成: 2026-11-09、基点 HEAD `a47ec50`。

## 1. Policy migration の検証と有効化

有効化は commit `64e2cfc`。記録の詳細は `README.md` §0 にある。

| 確認 | 結果 |
|---|---|
| 最初の patch を `a47ec50` に当てる | clean。結果は最初の提案 Policy と byte 一致 |
| rev2 の変更 | basis だけ（`stage2ProposalCommit: a47ec50f7fea20e3a00c570c37ca898fade7c548`、human、2026-11-09） |
| 既存の94件の Denied | 同じ順で全て残る（Stage 1 の凍結 fixture と比較） |
| 追加の10件の Denied | 残る |
| 実行の権限 | 増えない。Allowed に実行系の名前なし。実行系の denied 23件に例外なし |
| 完全一致の例外7件 | 削除・重複・付け替え・拡大・実行の追加を全て拒否（試験と `check.mjs`） |
| B2 の実行の定数 | 5つの `false` と空の信頼鍵の一覧は変わっていない（`true` にすると試験が fail） |
| Rollback | rev2 を `git apply -R` すると `a47ec50` と byte 一致し、Stage 1 の Policy で `check.mjs` が通る |
| patch の SHA-256 | `5928775723623c5e75495c87ad5ae01fd991738348c44a704e3b89c2efde3a01`（`runner-integration-code-only.r2.patch`） |
| Policy の SHA-256 | `b05b5b31eea3188cf39c65f4fb7b55cf441f98c1f3fdd11286ae5012227f4a5b`（live の `prep-policy.json`＝`proposed-prep-policy.r2.json`） |

## 2. 有効な Policy の範囲

phase `core-runner-integration-code-only`、scope `CORE_RUNNER_INTEGRATION_CODE_ONLY`。

- Allowed 20件、Denied 104件、例外7件。内訳は `README.md` §6.A に一覧がある。
- 許すのは、`packages/runner-controller/**` と `packages/candidate-generator/**` の code と、実行しない試験だけ。
- Lima・VM・guest・process・network・Candidate と参照の実行・measured・鍵・時計・private ledger・script・lockfile・workflow は、全て denied のまま。

## 3. 実装したものと、止めたもの

### 実装した（code と試験だけ）

| 変更 | 内容 |
|---|---|
| `candidate-generator`: G-01 | contract の engagement methodId を `node-external-file-access-trace/v1` に揃え、contract を再 seal した。承認済みの HD-B2P-02 に従う変更で、未決の H-11 / H-12 には依存しない。生成器は他の methodId を `unsupported_engagement_method` で拒否する。生成される file の golden SHA-256 と Candidate digest は変わらない（template を変えていないため） |
| `runner-controller/src/candidate-extractors.ts`: G-18 | 閉じた extractor registry（design.md §9.1 の4つ）。厳密な JSON document の解析: BOM、不正な UTF-8、余分な byte、複数の document、重複 key、-0、safe range を超える整数、Task A の JSON 方針の外を拒否。key が無ければ `missing` |
| `candidate-contract-compat.ts`: G-01 / G-02 の検出 | 既存の methodId preflight（変更なし）＋全 observable の extractorId が registry にあることを確かめる |
| `candidate-dependency-tree.ts`: G-09（H-09・H-10） | fixture から TargetArtifactManifest（§8.2）、`targetArtifactDigest`、`/phantom/node_modules/<name>` への read-only の配置計画（0555 / 0444）を作る。materialize した tree の再照合（すり替え・追加・欠落・特殊 file・実行 bit） |
| `candidate-runtime-bundle.ts`: G-10（phantom 側） | P0 / P1 の bundle manifest（guest path、SHA-256、mode）と bundle digest。参照アプリと `reference.json` の混入、依存の shadowing、依存のすり替え、宣言外の依存を拒否。guest に置いた tree の再照合 |
| `candidate-handoff.ts`: G-08、G-15 の一部 | 保存した admission を信用しない。artifact を読み直し、再生成で admission をやり直し、generator の code digest を repository の source から Runner が計算して照合する。期待する manifest digest を与えれば照合する。結果は常に `executionPermission: NOT_GRANTED` |
| `code-integrity.ts` | generator の source を読むだけの関数（`readCandidateGeneratorSourceText`）を足した。Execution Integrity Manifest は変えていない |
| `candidate-run-record.ts`: G-19 | Task A RunRecord を組み立てる。受け付けるのは合成の試験 fact だけ（`evidenceClass: synthetic`、`producerId` は `synthetic-` で始まる、provenance は `claim`）。measured と runner_recorded の fact は拒否する。engagement は `extractor_failed` / `absent`（H-13）。全ての binding を照合し、`validateRunRecord` を通す |
| `candidate-run-request.ts`: G-13 の一部 | run request の閉じた schema。承認済みの guest runtime pin 以外は拒否。invocation と authorization は `BLOCKED_BY_HUMAN_GATE` の値だけ受け付ける。readiness は常に `ready: false`・`NOT_GRANTED` |
| `test/boundary.test.ts` | 規則の変更（報告対象）: `src/candidate-handoff.ts` だけが `../../candidate-generator/src/index.ts` を import してよい。新しい試験を「一時 directory にだけ書く試験」の一覧に加えた |

### 止めたもの（`BLOCKED_BY_HUMAN_GATE`）

| 対象 | 判断 | 止めた理由 |
|---|---|---|
| Candidate の stdout の形と extractorId の fixture 変更（G-02・G-03）、起動の仕様（G-04） | H-11 | 入出力の契約が未決 |
| 参照の入口、`package.json`、pin の digest 方式（G-05〜G-07）、参照側の bundle | H-12 | 参照 fixture の補修が未決 |
| Lima の `copy` / `shell` の argv（G-11）、Runner Agent の source（G-12）、bundle の転送形式 | H-14 | guest への経路が未決 |
| 新しい認可の operation の schema（G-14） | H-15 | 未決 |
| engagement の観測者（G-17） | H-13 | この Gate で承認されていない |
| Candidate run の orchestrator（G-16） | H-11・H-14・H-15、Stage 2B | 上の全てに依存する |

## 4. G-01〜G-19 の状態

| ID | 状態 | 根拠（試験） |
|---|---|---|
| G-01 methodId | CLOSED | fixture を修正。生成器と Runner の両方で、不正な methodId を拒否する試験 |
| G-02 extractorId | BLOCKED（H-11）。Runner 側の registry と検出は実装 | fixture の3つの observable が `extractor_not_in_registry` と報告される試験 |
| G-03 stdout の形 | BLOCKED（H-11）。検出は実装 | 生成器の source にある形では、`stdout-json/v1` で3つとも `missing` になる試験（実行していない） |
| G-04 起動の仕様 | BLOCKED（H-11） | run request が invocation を受け付けない試験 |
| G-05 pin の digest | BLOCKED（H-12）。TargetArtifactManifest は実装 | handoff が3つの pin の不一致を報告する試験 |
| G-06 参照の入口 | BLOCKED（H-12） | — |
| G-07 package.json | BLOCKED（H-12） | — |
| G-08 handoff | IMPLEMENTED | 再 admission、改ざんの拒否、未承認の manifest digest の拒否 |
| G-09 依存の tree | IMPLEMENTED（H-09・H-10） | 決定的、配置、すり替えの検出、不正な入力の拒否 |
| G-10 runtime bundle | PARTIAL: phantom 側の manifest と再照合は実装。転送は H-14、参照側は H-12 | 境界・すり替え・shadowing・mode・追加・欠落・digest |
| G-11 Lima copy / shell | BLOCKED（H-14） | — |
| G-12 Runner Agent | BLOCKED（H-14） | — |
| G-13 run request | PARTIAL: schema、runtime pin、互換性。invocation（H-11）と authorization（H-15）は保留 | runtime の不一致、methodId、extractorId、未知の field |
| G-14 認可の operation | BLOCKED（H-15） | — |
| G-15 generator の code digest | PARTIAL: handoff が repository から計算して照合。Execution Integrity Manifest への組み込みは未実施（§8 の risk 2） | 別の code digest の artifact を拒否する試験 |
| G-16 orchestrator | BLOCKED | — |
| G-17 engagement | BLOCKED（H-13） | RunRecord は engagement を `extractor_failed` にする |
| G-18 extractor registry | IMPLEMENTED | 正常系と、11種の拒否 |
| G-19 RunRecord | IMPLEMENTED（合成の fact だけ） | Task A の検証、欠測をそのまま残す、期待値を受け付けない、provenance の不一致11種 |

## 5. H-11 / H-12 / H-14 / H-15 の判断表

「元の問い」と「元の選択肢」は `README.md` §4 の表のとおり。この batch で見つかった選択肢を追記した。どれも Kiro は決めていない。

### H-11 Candidate の入出力の契約
- 元の問い: Candidate の入出力の契約。
- 元の選択肢:
  - (a) Runner が `/phantom/in/scenario.json` を read-only で置き、argv で path を渡す。stdout は `stdout-json/v1`。
  - (b) Stage 1 のまま（scenario を Candidate に同梱、argv に scenarioId）で、stdout だけ直す。
- 追加の選択肢:
  - (c) 観測を stdout ではなく `observation-file-json/v1`（試行ごとの `/phantom/out/observations.json`）に書く。生成物の静的検査は絶対 path の文字列と環境変数を拒否するので、Runner がその path を argv で渡す必要がある。
- 推奨: (a)。参照と分身に、Runner が同じ byte の入力を渡せる。入力は contract の digest で照合できる。
- Security: (a) と (c) は、Candidate が Runner の決めた path だけを argv で受け取る。(b) は Candidate が自分の tree から入力を読むので、参照側と入力の同一性を Runner が保証できない。
- 実装: generator の template と fixture（extractorId）、run request の invocation、Runner Agent の起動。G-02〜G-04 を閉じる。
- Stage 2A への影響: ある（generator、fixture、run request）。
- 2B / 2C まで延ばせるか: 2B の決定的な workload も同じ起動の契約を使うので、2B の前に決めるのが安全。2C の前が限度。

### H-12 参照 fixture の補修
- 元の問い: 参照 fixture の補修。
- 元の選択肢: 参照アプリの入口（例: `consumer/run-scenario.js`）と、各 package の `package.json`（`"type": "module"`）を足す。pin を TargetArtifactManifest の digest に替える。
- 追加の選択肢:
  - 入口だけ足し、`package.json` は Runner が配置時に作る。ただし `package.json` も artifact の identity に入るので、fixture に入れる方が一貫する。
  - pin の digest 方式を2つ並べる。Task A の pin は1つの digest だけなので不可。
- 推奨: 元の案のまま。入口は Candidate の template と別の形で書く（似ていると Candidate が類似度の検査で拒否される）。
- Security: 参照も未信頼の code として扱う。`reference.json`（期待値）は VM に入れない（bundle で検査済み）。
- 実装: fixture、request（pin と ChangeSet の再 seal）、Stage 1 の golden の更新。G-05〜G-07 と参照側の bundle を閉じる。
- Stage 2A への影響: ある（fixture）。
- 延ばせるか: 参照の実行は 2C だけなので 2C の前まで延ばせる。ただし pin の方式（G-05）は RunRecord の environment に効くので、2C の前には必須。

### H-14 Lima の操作を増やすか
- 元の問い: Lima の操作を増やすか。
- 元の選択肢: `copy`（host → guest、固定 path）と `shell`（固定の Agent path と列挙した操作だけ）を閉じた集合に足す。
- 追加の選択肢:
  - (b) VM の作成時に、Lima の provision で bundle と Agent を入れる。`shell` は要らないが、provision は guest の root で script を動かすので、命令の通り道であることは変わらない。
  - (c) vsock 上の専用 Agent protocol。code が増え、新しい通信路の review が要る。
- 推奨: 元の案（`copy` と `shell` を、列挙した操作だけ）。B2 Entry の人間実行の harness が同じ2つで動いた実績がある。
- Security: `shell` は最も危険な通り道なので、操作の列挙、引数は検査済みの値だけ、文字列の連結なし、環境変数は最初から組み立てる。
- 実装: `lima-command.ts` の閉じた集合、backend の preflight、Agent の source。G-10 の転送、G-11、G-12 を閉じる。
- Stage 2A への影響: argv の構築と Agent の source だけ。実行はしない。
- 延ばせるか: 2B の Policy migration の前まで延ばせる。2A の他の作業はこれを待たない。

### H-15 実行の認可の operation
- 元の問い: 実行の認可の operation。
- 元の選択肢: `B2_SMOKE_1VM` に加えて、`RUNTIME_VALIDATION_1VM`（2B）と `CANDIDATE_RUN`（2C）を別々に作る。payload に manifest digest・Candidate digest・参照 snapshot・contract・ChangeSet・VM 上限数を入れる。
- 追加の選択肢:
  - 既存の `B2_SMOKE_1VM` を拡張する。1つの署名の意味が広がるので推奨しない。
  - 2C を、2C-i（VM 4台）と 2C-ii（VM 24台）で別の operation にする。H-07 の段階に合う。
- 推奨: 段階ごとに別の operation、単一使用の nonce。2C は VM の上限数で段階を分ける。
- Security: 最も影響が大きい。1つの署名で複数の段階を許さない。検証は鍵と時計（H-03）が入るまで REFUSED のまま。
- 実装: `human-authorization.ts` の payload の schema と、binding の検査。G-14 を閉じる。
- Stage 2A への影響: schema だけ。検証は REFUSED のまま。
- 延ばせるか: 2B の前まで延ばせる（署名つきの実行の前提）。

## 6. 試験と結果（2026-11-09、作業 tree、Node v26.8.1、macOS arm64）

| コマンド | 終了コード | 結果 |
|---|---|---|
| `node tools/prep/check.mjs` | 0 | `PREP_STATIC_OK checks=95` |
| `node tools/prep/ci.mjs` | 0 | `PREP_CI_ENTRY_OK`、check.test 130 pass、39.3 s |
| `node --test tools/b2-entry/test/` | 0 | 155 pass |
| `npm test` | 0 | node:test 827 pass（runner-controller の新しい試験23件を含む）、Vitest 371 pass、candidate-generator 53 pass |
| `npm run typecheck` | 0 | OK |
| `npm run test:b1` | 0 | 107 pass、2 skipped（変更前から） |
| `git diff --check` | 0 | OK |

依頼された負の試験と、その場所（`packages/runner-controller/test/candidate-integration.test.ts`、generator は `input-contract.test.ts`）:

| 依頼 | 試験 |
|---|---|
| 不正な methodId | generator（2種）、contract と profile（Runner 側）、run request |
| 不正な extractorId | extractor（4種）、contract の互換性、run request |
| 観測の欠落 | key が無い → `missing`、JSON でない stdout → `extractor_failed`、期待値で埋めない |
| digest の不一致 | artifact の改ざん、未承認の manifest digest、bundle の file・mode・bundle digest |
| 依存のすり替え | 偽の package の bytes、実行 bit、P0 に after の artifact、期待する digest の違い |
| 宣言外の依存 | Candidate の inventory に別の package |
| 参照と Candidate の境界 | 参照アプリと `reference.json` の混入、`node_modules` の shadowing、P セルに参照 snapshot の binding |
| 認可のない実行 | 新しい module が transport・binding・gate・orchestrator・Lima に届かない、package entry から出ない、readiness は常に false、実行の定数は不変 |
| 対応外の guest runtime | 版・arch・archive の SHA-256・欠けた field |
| Evidence の来歴の不一致 | bundle・cell・scenario・trial・置いた依存・変更の適用・未登録の cell・measured・runner_recorded・Runner に見える producer |

実際の guest の実行は試験していない（追加の人間の認可が要る）。

## 7. ローカル commit

| SHA | 内容 |
|---|---|
| `64e2cfc` | Stage 2A Policy の有効化（basis `a47ec50`） |
| `cf18350` | generator: engagement method の整合（G-01） |
| `1c22534` | runner-controller: Stage 2A の統合の契約（G-08〜G-10・G-13・G-15 の一部・G-18・G-19） |
| `f6a0de3` | この報告（初版） |
| この表の更新 | commit の SHA を記入した commit |

## 8. 残る security risk

1. `ci.mjs` の check.test は 39〜42 s（上限60 s）。端末によって余裕が減る。
2. G-15 は一部だけ。Execution Integrity Manifest（人間が署名する `auditedCodeDigest` の元）は generator の source を含まない。generator を変えても、署名の対象の digest は変わらない。組み込みは B2 の integrity 契約の変更なので、別に review する。
3. handoff は repository の source を読んだ時点の digest を使う。読んだ後から実行までの変更は、実行の前後の context snapshot（既存）に generator を加えるまで検出しない。
4. 参照アプリの混入の検査は bytes の hash だけ。書き換えた参照 code は hash では捕まらない（generator の admission の類似度の検査に頼る）。
5. 生成器の `readArtifact` は fixtures と OS の一時 directory だけを読む。製品の staging（H-04 の private root）には、review した入力 root の変更が要る。
6. Synthetic の fact は provenance `claim` にした。実行の fact の経路（`runner_recorded`）は未実装で、2C で別に review する。
7. engagement の観測者が無い（H-13）。このままでは Verifier の結果は UNVERIFIED になる。
8. fixture の `sourcePackageIntegrity`（`synthetic_fixture` の形）は、Kiro が H-09 の範囲で決めた schema。review の対象。
9. runner-controller の境界試験の規則を1つ変えた（handoff の import）。

## 9. 次の Human Gate

**`STAGE_2A_CONTRACT_DECISIONS`**: §5 の H-11 と H-12 の決定（G-02〜G-07 と参照側の bundle を閉じるため）。
H-14 と H-15 は、同じ Gate で決めても、2B の Policy migration の Gate まで延ばしてもよい。

## 10. 求める権限

- H-11・H-12 の実装には、新しい Policy の権限は要らない。有効な 2A の `generator_runner_contract_alignment`・`candidate_reference_fixture_authoring` の範囲に入る。必要なのは人間の判断だけ。
- H-14・H-15 の code（argv の構築と schema）も、2A の `lima_copy_shell_command_construction`・`candidate_run_authorization_schema` の範囲に入る。必要なのは判断だけ。
- G-15 の完了（Execution Integrity Manifest に generator の source を加える）: 明示の承認を求める。B2 の integrity 契約の意味を変えるため。
- 実行（2B・2C）と measured（Stage 3）は、それぞれ別の Policy migration と Human Authorization が要る（`README.md` §6.B〜D）。この報告では求めない。
