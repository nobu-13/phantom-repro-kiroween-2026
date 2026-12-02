# WP-D Unified Readiness 実装記録（HD-0034、コードのみ）

- Decision：HD-0034（`decisions/HD-0034.md`）
- Baseline：`a79bbbbff2ae264790c9ac85b1e10760a6af81c4`
- Scope：`WP_D_UNIFIED_READINESS_CODE_ONLY`、phase `wp-d-unified-readiness-code-only`
- Execution Permission：NOT_GRANTED。実行したものはない（executionStatus NOT_RUN、verdict NONE）

## 1. Pipeline と実装の対応

| 段 | 実装 | 本番での状態 |
| --- | --- | --- |
| Human Authorization | 既存の Authorization v2（署名・Scope・Nonce は gate が検証）。Harness は発行・署名・変更の API を持たない | 信頼 anchor が空のため常に拒否 |
| Automated Preflight | `reference-probe-execution-harness.ts` の 8 段（HARNESS_PORTS、PRODUCTION_PRECONDITION、POLICY、AUTHORIZATION_SCOPE、ROOTS、RUNTIME_ARCHIVE、TRUST_ANCHOR、WATCHDOG） | PRODUCTION_PRECONDITION で REFUSED |
| Authorized Single-Trial Execution | 既存の `executeReferenceProbe`（PRODUCTION）または TEST wiring を 1 回だけ呼ぶ。再試行なし | 到達しない |
| Automated Evidence Collection | `reference-probe-evidence-manifest.ts`（Manifest v1） | 到達しない |
| Automated Evidence Audit | `reference-probe-evidence-audit.ts`（A1〜A15、PASS / FAIL / NOT_PROVEN） | 到達しない |
| Human Final Review | 常に `PENDING`。コードは完了にしない | — |
| Recovery / Watchdog | `reference-probe-recovery.ts`、`reference-probe-watchdog.ts`（判断のみ） | OS 結線なし（HA-5） |
| D1 readiness | `reference-probe-production-config.ts`、`reference-probe-runtime-archive.ts`、`reference-probe-trust-anchor.ts` | fact port 未結線、登録なし |

## 2. 設計からの変更点（理由つき）

1. 例外は `runner_controller_integration` と `gate_permit_or_controller_change` の 2 件だけにした。設計第 7 節の `reference_probe_trusted_clock_binding`、`production_run_timer_binding`、`reference_probe_production_staging_writer` の例外は作らなかった（HD-0034 第 4 節）。そのため orchestrator に clock / timer の組み立て口、registry root の origin 検査、heartbeat ポートは追加していない。root の origin 分離は Harness の ROOTS 段（production-config）で行う。
2. orchestrator の変更は、既存の production precondition を返す読み取り専用 export 1 件（7 行）だけにした。この block を除くと a79bbbb の bytes に戻ることを静的試験で固定した。
3. 新規 src の `runtimePin` という名前は `boundary.test.ts` の規則（src に runtimePin field を置かない）に当たるため使わない。PRODUCTION は常に `NODE_RUNTIME_PIN` で照合し、上書きの口はない。TEST は TEST gate と同じく、宣言された合成 archive の digest（`SYNTHETIC_TEST_PIN`）で照合する。完全な offline 照合（gzip / tar / ELF、SHASUMS）は合成 archive で単体試験した。
4. Manifest に `archiveSha256` と `archivePinMode` を加えた。Authorization の pin（実 pin）と TEST の合成 archive が意図して異なるため、A3 で区別する（SYNTHETIC_TEST_PIN は SYNTHETIC_PIPELINE 以外では FAIL）。
5. `canonical-digest.ts` の canonicalJson は null を扱わないため、Manifest 用に null だけを加えた `canonicalEvidenceJson` を置いた。
6. TEST の Lima 側 root（vmConfig、LIMA_HOME）は `/private/tmp` 直下も認める。macOS の OS tmpdir（56 文字）では Lima socket path が 104 bytes を超え、既存の transfer command 構築が拒否するため。TEST では何も作らない（FAKE Lima、fact は宣言値）。socket 長の規則は PRODUCTION だけに適用し、TEST では `notApplicable` に明示する。PRODUCTION では system の一時 directory（/tmp、/private/tmp、/var/folders など）を root にできない。
7. 公開用 Summary は「review summary」として作る。allowlist で digest と outcome の enum だけを写し、書き出し・公開はしない。`public_verification_summary_generation`、`evidence_publication`、`sharing` は Denied のまま。

## 3. 安全上の懸念の確認（成立しなかったもの）

- 疑い：`runReferenceProbeCore` は VM lifecycle の command に `request.limaContext` を使い、transfer には Execution Binding の `executionInput.transfer.lima` を使う。Authorization が署名するのは後者だけなので、両者が異なると、署名されていない LIMA_HOME で VM を作れるのではないか。
- 再現試験：`request.limaContext.limaHome` だけを別の値にした request を TEST wiring で実行した（FAKE primitive、fixture の test root のみ、リポジトリ外の一時試験）。
- 結果：`REFUSED`、stage `SCOPE`、rule `scope_attach_refused`。FAKE primitive が受け取った command は 0 件。既存の `AsyncRealLimaTransport.attachTransferScope` が、transport と scope の Lima context の一致を要求している（`async-process-transport.ts`）。懸念は成立しない。
- Harness の AUTHORIZATION_SCOPE 段の同じ検査（`lima_context_not_bound_transfer_context`）は、orchestrator に入る前の多層防御として残した（動的試験と Mutation H7 で確認）。

## 4. 試験

新規 8 ファイル、55 件（runner-controller 全体 1084 件）。既存 test の修正は 3 ファイルで、新しい module 名を allowlist に加えただけ。

- D1：root 規則（owner、mode、kind、link、重なり、リポジトリ、test 接頭辞、origin の取り違え、socket 長）、fail-closed の precondition 判定、pin 照合（一致・不一致・サイズ・SHASUMS・pin と期待値・構造）、anchor 候補（形式・期間・operation・鍵種別・秘密鍵らしい入力・登録提案）
- D2：本番入口の REFUSED（registry の bytes と listing が不変、FAKE primitive の command 0 件）、未発行・複製・look-alike ports の拒否（port 呼び出し 0 件）、Preflight 12 通りの各失敗で execute・collection・後続 port の呼び出し 0 件、正常 TEST 試行（1 run、1 VM、cleaned、監査 PASS は合成 pipeline の整合のみ）、同じ Authorization の 2 回目・3 回目（新しい ports と新しい TEST capabilities）を durable registry が `nonce_replayed` で拒否、再試行なし、hard deadline（TIMED_OUT、監査 NOT_PROVEN）、Unknown Ownership（監査 NOT_PROVEN、Human Gate）
- D3：閉じた schema、digest、artifact の欠落記録、authorization digest の導出（生の nonce を含まない）、review summary の allowlist
- D4：A1〜A15 を PASS / FAIL / NOT_PROVEN の方向で（合成 run の evidence をメモリ上で改ざん）
- D5：state machine、crash 点、process identity（pid だけでは確認しない）、AUTO_RECOVERABLE の分類と Human Gate への経路、各条件の欠落、Watchdog の段階・誤対象の拒否・未確認時の Human Gate
- 静的：import と importer、Harness の非発行・1 回呼び出し・Preflight 順、Recovery / Watchdog の非実行、Evidence の非 Measured、orchestrator 差分、各 flag

試験で使う Ed25519 鍵は、既存 fixture がメモリ上で生成する TEST 用の鍵だけ（保存しない、製品の anchor ではない）。新規の anchor 試験は固定の合成 bytes を使い、鍵を生成しない。

## 5. Mutation

計画どおり 77 件。全件検出（動的 75、静的のみ 2）。毎回、対象 source の SHA-256 を変異前と復元後で照合し、77 件すべて一致した。

| 対象 | 件数 | 動的 | 静的のみ |
| --- | --- | --- | --- |
| production-config | 12 | 12 | 0 |
| runtime-archive | 6 | 6 | 0 |
| trust-anchor | 8 | 7 | 1（TA7：鍵種別検査の削除。厳密な SPKI 接頭辞が先に Ed25519 を保証する多層防御） |
| harness | 10 | 9 | 1（H4：Authorization 発行 API の追加） |
| manifest | 8 | 8 | 0 |
| audit | 15 | 15 | 0 |
| recovery と watchdog | 12 | 12 | 0 |
| orchestrator | 6 | 6 | 0 |

H2、H6、H9、O5 は、変異により試験が完了しなくなり、`--test-timeout` で失敗して検出された。H2 の初回実行は PC の再起動で中断し、変異が harness に残った。再開時に検出し、元の bytes に戻して SHA-256（a1ff7697…）の一致を確認してから再実行した。

結果は Kiro の開発 Evidence としてリポジトリ外に置いた（`/tmp/hd0034/mutation-results-final.json`）。

## 6. NOT_PROVEN（実 OS・実環境なしでは確かめられない）

- 実 OS の root の owner / mode / link（fact port の報告だけで判断している）
- 実 Lima の socket 名と path 長、hostagent の残留、VM の削除確認
- 実 archive の pin 一致と SHASUMS256.txt の PGP 署名
- 本番 Authorization の署名検証（anchor が空）
- 実 clock、実 timer、スリープ中の deadline
- 実プロセスの identity（pid、開始時刻、boot session）、TERM / KILL / reap、process group の消滅
- 外部 Watchdog が別プロセスとして止められること
- fsync の耐久性、Disk Full、実ファイルシステムでの部分書き込み
- Fence 封印後に command がないことの観測（TEST では FAKE primitive の command 数で観測）
- Evidence の真正性（digest は完全性の検査で、第三者による実行証明ではない）

## 7. 今後必要な Human Authorization

- HA-2b：本番配線の最後の一段（clock、timer、fact port、adapter、VM config writer）と ISOLATED 規則の改訂
- HA-3：実 archive の取得と PGP 検証
- HA-4：実鍵の生成と trust anchor 登録
- HA-5：実 OS Harness の実行、外部 Watchdog の OS 結線
- HA-6：実行 CLI、flag の切り替え、Guest flag、署名済み Authorization、実行そのもの
- HA-7：所有権が未解決のときの Recovery
- HA-8：Evidence の昇格と公開
