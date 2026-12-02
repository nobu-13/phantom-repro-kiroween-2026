# WP-D Production Readiness Core 実装設計と記録（HD-0036-A / HD-0036-A1、コードのみ）

- Decision：HD-0036-A（追記 HD-0036-A1、`decisions/HD-0036-A.md`）
- Baseline：`3db4dd498b9d1b5d3ce0a7353eadfc50961c8dbd`
- Scope：`WP_D_PRODUCTION_READINESS_CORE_CODE_ONLY`、phase `wp-d-production-readiness-core-code-only`
- Execution Permission：NOT_GRANTED。実行したものはない（executionStatus NOT_RUN、verdict NONE）
- 設計入力：HD-0036-A 第2〜10節と HD-0036-A1（HD-0036-A1 第1節）。Repository 内の既存文書から取った設計ではなく、両 Human Authorization を具体化した。「HD-0036統合設計」は Repository に存在しない。
- 対象：WP-0、WP-1、WP-3、WP-4、WP-5。WP-2（本番結線）は HD-0036-B に分離し、ここでは実装しない。

## 1. 共通の不変条件

1. 純粋な判断コードだけ。新規 module は file、process、network、timer、clock、OS binding の module を import しない（`wp-d-readiness-boundary.test.ts` の IMPORTS で固定）。package entry（`index.ts`）は新規 module を export しない。
2. 外部とのやり取りは注入 port だけ。この Scope にある port は Fake（in-memory）だけで、本番 port はない。本番入口は常に REFUSED（`storeEvidenceArtifactProduction`、`driveWatchdogStepProduction`、既存の `executeReferenceProbeHarness`）。
3. Fail-closed：欠測、形式違反、port の throw、範囲外の値は、拒否・NOT_PROVEN・Human Gate のいずれかになる。PASS や成功には推測で読み替えない。
4. 完全性・真正性・永続性を分ける。digest や chain は完全性（偶発的な変更の検出）だけを示す。真正性（誰が書いたか）と実 OS での永続性は常に NOT_PROVEN として明示する。
5. 判断と実 OS 操作を分ける。Signal、VM 停止・削除、Lock 解除、Recovery 記録は行わない。判断結果は意図（intent）であり、何かが止まった証拠ではない。
6. 既存形式を変えない：Journal、Ledger、Registry、Manifest v1 の schema、`lima-command.ts`（operation allowlist を含む）、orchestrator、`boundary.test.ts` は変更しない。
7. 実行フラグ、Golden、Human Gate、`TRUSTED_REFERENCE_PROBE_KEYS`（空）は変更しない。

## 2. モジュール別の責務・Interface・障害時の挙動

### WP-0 Evidence Boundary Closure

`reference-probe-evidence-audit.ts`

- `classifyJournalCommand(command)` → `{ form, vm }`。form は既存 7 形式（version、list、create、start、delete、copy、shell）、`UNKNOWN_OPERATION`、`MALFORMED` のいずれか。7 形式は `lima-command.ts` と `candidate-lima-transfer.ts` の argv（program と引数を空白 1 個で連結）に一致するものだけ。shell は `--workdir / <vm> sudo -n <words>`、copy は `<vm>:<guestDir>` を要求する。VM 名は `prc-` + 16 hex。
- `vmNamesOfCommands` は `classifyJournalCommand` を使い、不明な操作も形式違反も `unparseable` に数える（3db4dd4 では不明な操作を読み飛ばしていた）。戻り値の形 `{ names, unparseable }` は変えない。
- A5：`unparseable > 0` も VM に到達した証拠として扱い、NOT_PROVEN（`journal_vm_command_unparseable`）。別の VM 名は従来どおり FAIL。
- A10：journal の各 command が 7 形式外なら NOT_PROVEN（`journal_command_operation_unknown` / `journal_command_form_unknown`）。
- `auditReferenceProbeEvidence` は内部の例外を外へ出さない。例外時は全 rule が NOT_PROVEN（理由 `audit_internal_error`）、scope `AUDIT_ERROR`。PASS にはならない。

`reference-probe-execution-harness.ts`

- 実行結果（`stage`、`executionError`、`report`）と収集結果を分けた。収集結果は `evidenceStatus`：`NOT_COLLECTED`（preflight 拒否）、`COMPLETE`、`COLLECTION_ERROR`。Manifest v1 の Outcome（実行結果）には新しい値を加えていない。
- 二次障害は固定 code（`POST_EXECUTION_ERROR_CODES`：`ARTIFACT_PORT_THREW`、`ARTIFACT_PORT_INVALID`、`ENVIRONMENT_FACT_THREW`、`TIMING_FACT_THREW`、`COMMANDS_AFTER_SEAL_THREW`、`MANIFEST_BUILD_THREW`、`MANIFEST_REJECTED`、`AUDIT_THREW`、`COLLECTION_THREW`）で `postExecutionErrorCodes` に記録する。例外の message は保存しない。既存の `postExecutionError` は「`_THREW` の code が 1 件以上」の要約として残した。
- 収集の継続：artifact は registry、ledger、journal の順に、前の失敗に関係なく 1 件ずつ試す。port の答えは閉じた形（`{role, bytes}` または `{role, failure}`）だけを受け付け、それ以外は `ARTIFACT_PORT_INVALID` + UNREADABLE。
- 縮退結果：environment / timing の fact が throw した場合、Manifest の build が throw した場合、Manifest が schema で拒否された場合は Manifest を作らず、閉じた schema の `DegradedEvidenceRecord`（`phantom-repro/reference-probe-degraded-evidence/v1`）を返す。内容は実行の事実（stage、executeCalls 1、executionError、reportResult）、code、その時点までの artifact の status と SHA-256、`processState UNKNOWN`、`recovery OPERATOR_REQUIRED`、`auditVerdict NOT_PROVEN`。`degradedEvidenceSchemaRules` が形式と fail-closed の主張を検査する。実行例外のときは reportResult `NONE`（成功を推測しない）。
- `harnessEvidenceVerdict(result)`：この module が発行した結果だけを読み、`COMPLETE` かつ code 0 件かつ Manifest と audit があり、縮退記録がないときだけ audit の verdict を返す。それ以外は NOT_PROVEN（audit が FAIL なら FAIL）。

`reference-probe-evidence-manifest.ts`：変更なし（Outcome に COLLECTION_ERROR を加えない設計にしたため）。

### WP-1 Time / Heartbeat / Evidence Store Core

`reference-probe-time-guard.ts`

- `evaluateTimeGuard({ policy, reading, previous?, highWaterEpochMs?, window? })` → `TIME_OK` / `REFUSE` と rule。clock は読まない（`clockSource CALLER_SUPPLIED`、`clockTrust NOT_PROVEN`）。
- 拒否条件：policy・reading の欠落と形式違反、不確かさの超過、high-water mark より前、wall clock の巻き戻り、monotonic の逆行、wall と monotonic の進みの差（両方向）、読み取り間隔の超過、validity window から不確かさ区間がはみ出すこと。
- 閾値に既定値はない。policy は各閾値と根拠（`basis: { kind: DESIGN_ASSUMPTION | EXISTING_TOLERANCE, reference, verified: false }`）を必ず持つ。`MEASURED` / `VERIFIED` や `verified: true` は拒否する（この Scope に実測の clock evidence はない）。結果は常に `thresholdStatus PROVISIONAL_NOT_VERIFIED`。既存の `HOST_CLOCK_TOLERANCE_MS`（1000 ms、HP-03-a の運用前提）は EXISTING_TOLERANCE として名指しできるが、検証済みの安全値として固定しない。

`reference-probe-heartbeat.ts`

- 形式 `phantom-repro/reference-probe-heartbeat/v1`：1 行 1 canonical JSON `{v, runId, session, seq, monotonicMs, prev, digest}`、seq は 0 から欠番なし、prev は GENESIS または前行の digest、digest は digest を除いた canonical JSON の SHA-256。
- `parseHeartbeatText` は形式・chain・run・session 変化・monotonic 逆行を検査する。末尾の不完全行は heartbeat として読まない。
- `assessHeartbeat` → liveness `ALIVE` / `NOT_ALIVE` / `UNVERIFIABLE`。ALIVE は整合した chain の最終行が timeout 未満のときだけ。観測時刻より後の heartbeat は `FUTURE`（clock 異常）、不完全な末尾は `TORN_TAIL`、記録された session と違う・未記録は ALIVE にしない。`authenticity` と `sharedMonotonicClock` は NOT_PROVEN。

`reference-probe-evidence-store.ts`

- 状態遷移：EMPTY → ROOT_CHECKED → RESERVED → WRITTEN → SYNCED → VERIFIED → RECEIPTED。失敗は終端状態（REFUSED_REQUEST、REFUSED_ROOT、REFUSED_EXISTS、FAILED_DISK_FULL、FAILED_PARTIAL_WRITE、FAILED_SYNC、FAILED_READBACK、FAILED_DIGEST_MISMATCH、FAILED_PORT_ERROR）。終端からの遷移はない（再試行なし）。遷移は `transitionEvidenceStoreState` の 19 件だけ。
- Write Once：存在確認で既存なら作成を呼ばない。作成時に port が EXISTS を返しても置き換えない。
- 作成後の失敗では何も消さない（`cleanup NONE`、`residue PARTIAL_POSSIBLE` / `ENTRY_LEFT_FOR_OPERATOR`、`recovery OPERATOR_REQUIRED`）。
- Receipt は VERIFIED のときだけ発行する。key、size、bytes と read back の SHA-256、root の digest（path は残さない）。`integrity DIGEST_AND_READBACK_MATCHED`、`authenticity NOT_PROVEN`、`durability NOT_PROVEN_ON_REAL_OS`。`evidenceStoreReceiptMatches` は発行済みかつ未変更かつ同じ bytes のときだけ true。
- root は `reference-probe-production-config.ts` の `rootFactRules` で検査する（共通規則）。
- 本番 writer はない（`PRODUCTION_EVIDENCE_STORE_WRITER_BOUND = false`）。将来の writer の契約（`EVIDENCE_STORE_WRITER_CONTRACT`）：既存 entry を置き換えない排他作成、どの path 要素の symbolic link もたどらない、検証済み directory handle からの相対 open（path で確認してから使う TOCTOU を作らない）、owner-only、close 前の file sync、作成後の directory sync、rename / truncate / delete をしない、sync 後の read back digest 照合。

`reference-probe-production-config.ts`（Root 検証規則の重複解消）

- root の fact に対する規則（kind、real path、祖先 link、owner、mode）を `rootFactRules` に一本化し、layout 検査と Evidence Store が同じ関数を使う。path 形式は `isNormalizedAbsolutePath`、VM 名は `lima-command.ts` の `VM_NAME_PATTERN` を使う（重複していた正規表現を削除）。rule code と順序は変えていない（既存試験で確認）。null の fact は例外にならず `root_fact_unavailable` になる。

### WP-3 Runtime Attestation

`reference-probe-runtime-attestation.ts`、`reference-probe-runtime-archive.ts`（`runtimeIdentityOfPin` を追加）

- Record（`phantom-repro/reference-probe-runtime-attestation/v1`）は閉じた schema：recordClass（HUMAN_RECORDED / SYNTHETIC_TEST）、runtime（version、platform、arch、archiveFile）、archive（sha256、bytes）、shasums（SHASUMS256.txt の SHA-256、archive 行の値）、pgp（HUMAN_RECORDED_CHECK と署名 file の SHA-256・40 桁大文字の fingerprint・HD 番号、または NOT_RECORDED と null 3 件）、`cryptographicVerification NOT_PERFORMED_BY_THIS_MODULE`。
- `checkRuntimeAttestation`：record と pin（version、platform、arch、archive 名、sha256）の一致、渡された archive bytes と SHASUMS text の digest 一致、既存の offline pin 検査（gzip / tar / ELF、SHASUMS 行）。
- PRODUCTION は SYNTHETIC_TEST の record、承認 pin（`NODE_RUNTIME_PIN`）以外、PGP 確認記録なしを拒否する。TEST は HUMAN_RECORDED を拒否し、SYNTHETIC として表示する。SYNTHETIC_TEST の record が人の PGP 確認を主張することも拒否する。
- 人の PGP 確認記録は形式だけを検査する。暗号学的な署名検証ではない（`pgpSignatureVerification NOT_PERFORMED`）。`realArchive`、`realPgp`、`realRuntime` は常に NOT_PROVEN。download はしない。

### WP-4 Trust Anchor Preparation

`reference-probe-trust-anchor.ts`

- `trustAnchorRotationProposal`：旧 anchor と新 candidate の両方が CANDIDATE_VALID で、それぞれの check に digest で結び付いていること、key id と公開鍵が異なること、新しい鍵の開始が旧鍵の開始以上・終了以下（空白期間なし）、重なりが `MAX_ROTATION_OVERLAP_MS`（1 日、HD-0036-A の設計上の仮定で検証済みの値ではない）以下、HD 番号があること。出力は text だけ。
- `trustAnchorRevocationProposal`：key id、HD 番号、閉じた理由一覧から 1 つ。text だけ。
- どちらも `applied false`、trusted / revoked の一覧は変わらない（両方とも空のまま）。

`reference-probe-authorization-inspect.ts`

- 署名前の payload を検査し、人のための Summary を作る。署名・検証・登録・消費・書き込みはしない。鍵を読まず作らない。
- signing bytes（v2 domain 行 + canonical payload）の SHA-256 と長さ。`referenceProbeAuthorizationV2SigningBytes` と同じ bytes であることを試験で固定した（module 名に数字を含む v2 は import できないため、定数を複製して pin した）。
- operation、purpose、format、principal と key id、HD 番号、監査 commit、Scope（1 trial、1 VM、trial index 0、R1 × ctl-plain × trial 1）、validity（issuedAt ≤ notBefore < notAfter、24 時間以下、宣言された参照時刻が window 内）を検査する。
- nonce は SHA-256 だけを表示する。宣言された消費済み digest 一覧に含まれれば拒否する（Nonce Replay）。probe run id と VM 名も digest だけを表示する。
- `READY_FOR_HUMAN_REVIEW` は承認ではない（`signing NOT_PERFORMED`、`executionPermission NOT_GRANTED`、`referenceTime DECLARED_NOT_TRUSTED`）。

### WP-5 OS Identity / Watchdog Decision

`reference-probe-process-identity.ts`

- `parseProcessStatusText`：「PID PPID PGID LSTART」の 0 行または 1 行（見出し行は任意）。LSTART は `Www Mmm d hh:mm:ss yyyy` で、時刻 token `yyyy-mm-ddThh:mm:ss`（epoch に変換しない）にする。2 行以上、別 pid、形式違反は UNPARSEABLE。
- `parseBootSession`：boot session UUID（8-4-4-4-12）。
- `observeProcessIdentity` → `SAME` / `GONE` / `BOOT_SESSION_CHANGED` / `PID_REUSE_SUSPECTED` / `UNVERIFIABLE`。識別は (pid, 開始時刻, boot session)。pid だけでは何も識別しない。結果は recovery / watchdog の既存の observed 形式で返す（別 boot は watchdog では PID_REUSED、recovery では旧 Runner の終了 CONFIRMED）。

`reference-probe-watchdog.ts`（修正）

- 確認値（reaped、groupGone、vmAbsent）が CONFIRMED / UNCONFIRMED / UNKNOWN 以外なら `observation_invalid` で Human Gate。3db4dd4 では undefined のとき TypeError で落ちていた。
- heartbeat 時刻が観測時刻より後なら `heartbeat_after_observer_time` で Human Gate（「期限前」と扱わない）。
- `WATCHDOG_VM_OPERATION_SUPPORT = { stop: NOT_IMPLEMENTED, delete: NOT_BOUND }`。`REQUEST_VM_STOP_DELETE` は従来どおり意図だけ。

`reference-probe-watchdog-driver.ts`

- 1 回の呼び出しで 1 step：観測（clock、heartbeat、identity、reap、group、VM、host agent）→ `decideWatchdogStep` → port への要求は最大 1 件。
- port は `issueFakeWatchdogOperations` が発行した Fake だけ。copy や未発行の object は何も聞かずに REFUSED。`WATCHDOG_OS_OPERATIONS_BOUND = false`。
- Signal 要求と終了確認の分離：`REQUESTED` の答えは phase を進めるだけ（TERM_REQUESTED / KILL_REQUESTED）。終了は後続の観測（同じ boot で行なし、reap、group 消滅）だけで確認する。要求の拒否・不明・throw は Human Gate。要求の直前に identity が SAME であることを再確認する。
- VM 停止：`lima-command.ts` に stop がないため NOT_IMPLEMENTED（`lima-command.ts` は変更しない）。VM、instance directory、host agent を観測し、すべて消滅かつ ownership 解決済みなら DONE（VM 操作なし）、それ以外は `vm_stop_not_implemented` と残留理由で Human Gate。
- Human Gate になる条件：clock 不明、heartbeat が UNVERIFIABLE（改ざん・FUTURE・不完全）、pid 再利用の疑い、identity 不明、boot session の変化（行の有無に関係なく）、reap / group の不明、Signal 要求の不成立、状態なしの再起動。Human Gate と DONE は driver にとって終端。

`reference-probe-recovery.ts`（追加）

- `assessVmHostagentResidue`：VM、instance directory、host agent、ownership を見て、すべて消滅かつ ownership が解決済み（または記録なし）のときだけ `NO_RESIDUE_REPORTED`。host agent だけ残る、directory だけ残る、不明、ownership 未確認・不明はすべて Human Gate。`vmStop NOT_IMPLEMENTED`。
- `decideCrashRecovery`：registry 前の crash は NOTHING_TO_RECOVER。それ以外は発行済みの `assessRecovery` 結果と残留判断の両方が要り、両方が clean かつ信頼できる観測のときだけ OPERATOR_RECOVERY_ELIGIBLE。`TRUSTED_REAL_OS_OBSERVATION_AVAILABLE` は false なので、この Scope では常に HUMAN_GATE。`automaticRecovery NEVER`、`lockRelease OPERATOR_ONLY`。

## 3. 試験と受入条件

新規 8 ファイル 37 件と、既存 WP-D 試験への追加 1 件（静的）。runner-controller 全体は 1095 件から 1133 件。

| 試験項目（HD-0036-A 第4節） | 主な試験 |
| --- | --- |
| 正常系 | 各 module の正常経路（Receipt、TIME_OK、ALIVE、RECORD_CONSISTENT、READY_FOR_HUMAN_REVIEW、PROPOSED、SAME、DONE、COMPLETE） |
| 境界値 | drift・gap・high-water・window の境界、heartbeat timeout ちょうど、validity の notBefore / notAfter、rotation の重なり 1 日ちょうど、遷移数 19 |
| 不正データ | 各 schema の closed 違反、形式違反の command・status 行・boot session・heartbeat 行 |
| Timeout | heartbeat STALE、既存 harness の TIMED_OUT 試験（変更なし） |
| Unknown Ownership | 残留判断と driver の VM step（ownership UNCONFIRMED / UNKNOWN） |
| Crash | `decideCrashRecovery`（crash 位置、未発行の assessment、残留あり） |
| Disk Full / Partial Write / Digest 不一致 | Evidence Store の Fake port |
| Nonce Replay | 署名前検査の消費済み digest |
| Command 改ざん | journal の stop 置換・形式破壊・別 VM（chain は再計算）、heartbeat の改ざん |
| Process Identity 不一致 | pid 再利用、別 boot、別 pid の行 |
| Watchdog 観測不能 | port の throw（clock、identity、reap、group、VM、host agent）、FUTURE heartbeat、確認値なし |
| Synthetic / Measured 分離 | 合成 Attestation の本番拒否、SYNTHETIC_PIPELINE、Receipt の durability NOT_PROVEN |
| Production Refusal | Evidence Store・driver の本番入口、harness 本番入口の NOT_COLLECTED |

受入条件：全回帰 PASS、Mutation の生存 0、全 Mutation 後の source SHA-256 一致、承認外ファイルの変更 0 件、実 OS 操作 0 件。

## 4. Mutation

85 件（WP-0 22、WP-1 24、WP-3 8、WP-4 11、WP-5 20）。結果：84 件を動的に検出、1 件（M14）は静的試験だけで検出、生存 0。毎回 source を元の bytes に戻し、SHA-256 の一致を確認した（全 28 の `reference-probe-*.ts` で一致）。

- 初回の生存 3 件を試験の不足として扱い、source を変えずに試験を追加した：M21（実行例外と fact 失敗が重なったとき縮退記録が成功を推測する）→ 動的試験を追加。M75（別 boot で pid の行がないとき driver が reap 確認へ進む）→ 動的試験を追加。M14（evidence verdict の追加条件）→ 収集失敗で Manifest がある場合は audit も必ず NOT_PROVEN になるため動的には到達しない多層防御。静的試験で固定した。
- 静的検出と動的検出は区別して記録した。静的検出は動的 evidence ではない。

## 5. NOT_PROVEN（この Scope では証明しない）

- 実 OS：ps / sysctl の実出力形式、開始時刻 1 秒分解能での pid 再利用、boot session の実値、Signal の到達と効果、process group と host agent の実際の状態、VM の実在・停止・削除。
- Clock：host clock の正しさ、Runner と Watchdog が同じ monotonic clock を共有すること、sleep 中の挙動、閾値（いずれも PROVISIONAL_NOT_VERIFIED）。
- Evidence Store：実 file system での永続性（fsync、directory sync、電源断）、symbolic link / TOCTOU 対策の実装、書き手の真正性。
- Heartbeat：書き手の真正性（同じ権限で有効な chain を書ける）。
- Runtime：実 archive、実 PGP 署名検証、実 runtime の挙動。
- Trust Anchor：実鍵、実署名、登録後の運用。
- Evidence 全般：production provenance、Measured Evidence（昇格しない）。

## 6. HD-0036-B に残す事項（WP-2、未実装）

- `reference-probe-production-bindings.ts`（存在しないことを check.test で確認）。
- Production Clock / Timer の結線（Time Guard の policy 値と根拠の決定を含む）。
- OS Process Binding の結線（status text と boot session を作る ps / sysctl 相当、Signal 送信）と、Watchdog driver の本番 operations port。
- Production Fact Port の結線。
- Evidence Store の実 file system writer（第2節の契約を満たすこと）。
- orchestrator の本番入口、Production Capability の組み立て、Production Precondition の本番配線。
- `boundary.test.ts` の ISOLATED 規則と IO Allowance（変更していない）。
- VM 停止：`lima-command.ts` に stop 操作を加えるかどうかは別の Human Decision が要る。この Scope では NOT_IMPLEMENTED のまま Human Gate へ送る。

## 7. 変更しなかったもの

`lima-command.ts`、`reference-probe-orchestrator.ts`、`reference-probe-evidence-manifest.ts`、`boundary.test.ts`、`index.ts`、registry、ownership journal、ledger store、gate、permit、Controller、guest agent、Golden、Human Gate、すべての実行フラグ、`TRUSTED_REFERENCE_PROBE_KEYS`、package.json、lockfile、CI workflow。
