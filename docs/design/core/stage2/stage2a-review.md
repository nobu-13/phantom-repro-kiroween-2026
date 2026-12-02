# Stage 2A review: 残りの作業・判断・G-15 の影響（PROPOSED）

状態: Stage 2A は PARTIAL。runtime の実行は未承認。作成: 2026-11-09、基点 HEAD `a8fa79c`。
Stage 2A の実装と試験の結果（`stage2a-closure-report.md` §6）は変えていない。この文書は文書だけで、code・Policy・Studio は変えていない。

## 1. Roadmap 上の位置（H0）

| Stage | 内容 | 状態 |
|---|---|---|
| 1 | Candidate Generator（code only） | 実装済み（条件付き受入） |
| 2A | Runner integration（code only） | PARTIAL（下の §4） |
| 2B | 隔離 runtime の検証（VM 1台、決定的な workload） | 未承認 |
| 2C | Candidate と参照の実行 | 未承認 |
| 3 | Measured Verification / REAL_OS Evidence | 未承認 |
| 4 | Share / Receive / Re-run | 未承認 |
| 5 | Packaging / Release | 未承認 |
| Studio stage（時期は未決） | UI-F01 ほか（`../studio-integration-backlog.md`） | REGISTERED / BLOCKED_BY_POLICY |

## 2. H-11 / H-12 / H-14 / H-15 の元の文言

`README.md` §4 の表から、そのまま写した（列: 問い｜選択肢｜推奨｜Security｜必要な認可）。

| ID | 問い | 選択肢 | 推奨 | Security | 必要な認可 |
|---|---|---|---|---|---|
| H-11 | Candidate の入出力の契約 | (a) Runner が `/phantom/in/scenario.json` を read-only で置き、argv で path を渡す。stdout は `stdout-json/v1`。(b) Stage 1 のまま（scenario を Candidate に同梱、argv に scenarioId）で、stdout だけ直す | (a)。参照と分身に同じ byte の入力を Runner が渡せる | 入力は契約の digest で照合する | 2A の `generator_runner_contract_alignment` |
| H-12 | 参照 fixture の補修 | 参照アプリの入口（例: `consumer/run-scenario.js`）と、各 package の `package.json`（`"type": "module"`）を足す。pin を TargetArtifactManifest の digest に替える | 足す。合成であることを明記し、Candidate の template とは別の形で書く（似ていると Candidate が拒否される） | 参照も未信頼として扱う | 2A の `candidate_reference_fixture_authoring` |
| H-14 | Lima の操作を増やすか | `copy`（host → guest、固定 path）と `shell`（固定の Agent path と列挙した操作だけ）を閉じた集合に足す | 足す。文字列の連結なし、引数は検査済みの値だけ | `shell` は命令の通り道なので、最も狭く作る | 2A に argv の構築だけ、2B で実行 |
| H-15 | 実行の認可の operation | `B2_SMOKE_1VM` に加えて、`RUNTIME_VALIDATION_1VM`（2B）と `CANDIDATE_RUN`（2C）を別々に作る。payload に manifest digest・Candidate digest・参照 snapshot・contract・ChangeSet・VM 上限数を入れる | 段階ごとに別の operation。単一使用 | 1つの署名で複数の段階を許さない | 2A に schema だけ（検証は REFUSED のまま） |

`stage2a-closure-report.md` §5 で足した選択肢: H-11 (c) `observation-file-json/v1`、H-12 の2つの変形、H-14 (b) Lima provision・(c) vsock の専用 protocol、
H-15 の B2_SMOKE の拡張（非推奨）と 2C-i / 2C-ii の分割。

## 3. 実行しない integration code を完成させるのに最小限必要な判断

人間に答えてほしい問い（それぞれ1つの選択）:

1. **H-11**: Candidate は scenario 入力をどこから受け取り、観測をどこへ書くか。
   (a) Runner が置く `/phantom/in/scenario.json` を argv の path で受け取り、stdout に `stdout-json/v1`（top-level の key が observableId）
   ／(b) Stage 1 のまま scenario を同梱し、stdout の形だけ直す
   ／(c) (a) の入力で、観測は `observation-file-json/v1`。
   → G-02・G-03・G-04 と run request の invocation を閉じる。
2. **H-12**: 参照 fixture に、(i) 参照アプリの入口、(ii) package ごとの `package.json`（`"type": "module"`）を足し、
   (iii) contract と ChangeSet の pin を TargetArtifactManifest の digest に替えて再 seal してよいか（3つまとめて、または個別に）。
   → G-05・G-06・G-07 と参照側の bundle を閉じる。Stage 1 の golden の値が変わる。
3. **H-14**: guest への経路を、(a) `copy` と `shell`（列挙した操作だけ）／(b) Lima provision／(c) vsock の専用 protocol のどれにするか。
   2A で作るのは argv の構築と Agent の source だけ。
   → G-10 の転送・G-11・G-12 を閉じる。
4. **H-15**: 段階ごとの別 operation（`RUNTIME_VALIDATION_1VM`・`CANDIDATE_RUN`、2C を VM 数で分けるか）と、payload の項目。
   2A で作るのは schema だけで、検証は REFUSED のまま。
   → G-14 を閉じる。

最小の組: **H-11 と H-12** で、generator・fixture・参照側の bundle・run request が完成する。
H-14・H-15 は 2B の Policy migration の Gate まで延ばせる。延ばした場合、G-11・G-12・G-14・G-16 は 2A の中で BLOCKED のまま残る。
H-13（engagement の観測者）はこの Gate の対象外で、実装しない限り RunRecord の engagement は `extractor_failed` のまま。

## 4. G-15: generator の source を Execution Integrity Manifest に加える影響（変更していない）

現状: Execution Integrity Manifest v2（`code-integrity.ts`、`eim-v2:sha256:…`）は `packages/runner-controller/src`・`packages/verifier-core/src`、
`INTEGRITY_FILES`（root の `package.json`・lockfile・`prep-policy.json`・2つの package の `package.json`）、`canonicalize` とその workspace link を覆う。
Stage 2A の handoff は、generator の code digest を repository から計算して artifact の記録と照合するが、署名の対象には入っていない。

変更の案: `INTEGRITY_SOURCE_TREES` に `packages/candidate-generator/src` を加える（`TRUST_BOUNDARY`）。
generator の fixture（参照・request・static policy）も実行の入力なので、`packages/candidate-generator/fixtures` を加えるかは別の判断にする。

| 影響の先 | 内容 |
|---|---|
| 署名の対象の意味 | `auditedCodeDigest` が generator も覆う。generator を変えると digest が変わり、Gate が `code_differs_from_audited_digest`、実行の後の binding が `code_changed_during_run` で止める（望む挙動） |
| 既存の digest | 全ての `eim-v2` の値が変わる。版を上げる（`eim-v3:`）か v2 のまま意味を変えるかの判断が要る。v2 のまま変えると、以前に記録した digest と比べられなくなる |
| Human Authorization | `DIGEST` の正規表現（`human-authorization.ts:89`）と、受け付ける版の規則。v3 にするなら v2 を拒否する規則を足す |
| 試験 | `test/support/hardening-fixtures.ts` の `fakeRepo` に `packages/candidate-generator/src` を加える。`execution-integrity.test.ts` の file の一覧と変更の試験、`code-integrity.test.ts`、orchestrator の試験 |
| 文書 | `b2-async-execution-boundary.md`（Integrity Manifest の節）、runner-controller の README、`b2-real-smoke-1vm-plan.md` |
| B2 の 1-VM Smoke | generator を使わない Smoke の digest も変わる。Smoke の範囲を変えないなら、generator を含めるのは Candidate run の operation だけにする案もある（manifest を operation ごとに分ける） |
| Policy | B2 の integrity 契約の変更。2A の Allowed（`candidate_artifact_handoff` など）の文言に入るかは解釈が分かれるので、明示の承認を求める |
| Verifier の契約 | 変わらない（Task A は `eim` を使わない） |

推奨: `eim-v3`（generator の src と fixture を含む）を Candidate run の operation 用に足し、B2 Smoke の v2 は変えない。版の間の fallback は作らない。
決めること: (1) 含める範囲（src だけ／src と fixture）、(2) 版を上げるか、(3) Smoke と Candidate run で manifest を分けるか。

## 5. 残っている Stage 2A の作業

| ID | 作業 | 待っている判断 |
|---|---|---|
| S2A-WP2 | generator 1.1.0: 入出力の契約、extractorId、fixture の補修、識別子の重なりの検査、新しい golden | H-11、H-12 |
| S2A-WP3 残り | 参照側の bundle（R0 / R1） | H-12 |
| S2A-WP5 | Lima の転送の argv と Runner Agent の source | H-14 |
| S2A-WP6 | engagement の trace parser | H-13 |
| S2A-WP8 | 認可の operation の schema | H-15 |
| S2A-WP9 | Candidate run の orchestrator（偽 backend、製品は REFUSED） | 上の全て |
| G-15 完了 | Integrity Manifest への generator の追加 | §4 の3つの判断と明示の承認 |
| 運用 | `ci.mjs` の check.test 39〜42 s（上限60 s）の余裕 | なし（次の code-only の作業で測り直す） |

## 6. 次の code-only の work package（H-11・H-12 の承認後に着手）

**S2A-WP2＋WP3R「契約の整合」**（Stage 2A の範囲内、新しい権限なし）:
1. generator の template を H-11 の選択に合わせ、fixture の contract の extractorId を registry の値に替えて再 seal する。
2. 参照 fixture に入口と `package.json` を足し、pin を TargetArtifactManifest の digest に替える（H-12）。参照の file の SHA-256 と snapshot digest は変わる。
3. 参照側の bundle（R0 / R1）を、参照アプリの snapshot と依存の tree から作る。phantom 側と型で分ける。
4. 識別子の重なりの検査（参照の非公開の識別子と Candidate の識別子の共通部分は interaction spec の名前だけ）。
5. 試験: 新しい golden、`checkRunnerContractCompatibility` が fixture を受け付けること、3つの pin の finding が消えること、参照側の bundle の境界、
   Stage 1 の再現性と独立性の試験の更新。実行はしない。

完了の確認: `npm test`・`npm run typecheck`・`node tools/prep/ci.mjs`・`git diff --check`。

## 7. 次の Human Gate

**`STAGE_2A_CONTRACT_DECISIONS`**: §3 の H-11 と H-12（必須）、H-14 と H-15（任意、2B の Gate へ延ばせる）、§4 の G-15 の3つの判断（任意）。
どれも実行の権限を変えない。実行の権限（2B・2C）、Studio の変更（UI-F01）、Policy の変更は、この Gate の後に別の承認で扱う。
