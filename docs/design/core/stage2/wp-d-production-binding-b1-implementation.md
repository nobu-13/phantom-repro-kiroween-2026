# WP-D Production Binding B1 実装設計と記録（HD-0036-B1 / HD-0036-B1-A1、コードのみ）

- 承認：HD-0036-B1（Baseline 54d1f82）と HD-0036-B1-A1（B1 の停止後、開発前に決定）、HD-0036-B1-A2（654507f の独立監査の後に決定。第 8 節）、Ownership Monitoring Decision と HD-0036-B1-A3（e4725fb の追加監査の後に決定。第 9 節）。記録は `decisions/HD-0036-B1.md`。
- 設計入力：HD-0036-B0 統合設計（作業セッションでの Kiro の回答。Repository の文書ではない）。本書に B1 が依拠する部分を再掲する。
- 状態：executionPermission NOT_GRANTED、executionStatus NOT_RUN、verdict NONE。S6 NOT_REVIEWED、Gate1 PENDING_HUMAN_VERIFICATION、Gate2 NOT_COMPLETED、Gate3 NO-GO。
- 対象外：B2〜B4（実 Adapter、実 Filesystem Writer、Process Operations、ISOLATED 規則、Production Capability、読み取り専用の実環境検査、単一試行）。

## 1. 共通の不変条件

1. 純粋な判断コードと plain-data の Fake だけ。新規 module は file、process、network、timer、clock、OS binding の module を import しない（`wp-d-readiness-boundary.test.ts` の IMPORTS / USERS で固定）。package entry は新規 module を export しない。
2. 本番入口は常に REFUSED のまま：`executeReferenceProbe`（PRODUCTION_PRECONDITION の規則は不変）、`executeReferenceProbeHarness`、`storeEvidenceArtifactProduction`、`driveWatchdogStepProduction`。本番の facts port、ownership view、operations port、writer は存在せず、発行できない。
3. Fail-closed：欠測、形式違反、throw、未知の Capability は REFUSED / NOT_PROVEN / Human Gate。推測で PASS にしない。
4. 完全性・真正性・永続性を分ける。Fake の SYNCED / REQUESTED / CONFIRMED は「port の答え」であり、実 OS の結果ではない。
5. 変更しない：`lima-command.ts`、ownership journal v1、registry、ledger store、Manifest v1、gate、permit、Controller、`boundary.test.ts`（ISOLATED 規則・IO Allowance）、`src/testing/`、package entry、すべての実行フラグ、Golden、Human Gate、`TRUSTED_REFERENCE_PROBE_KEYS`（空）、`NODE_RUNTIME_PIN`。

## 2. モジュール別の責務・Interface・障害時の挙動

### 2.1 Production Preflight（P1-1）— `reference-probe-production-preflight.ts`（新規）

- `evaluateReferenceProbePreflight(origin, run, evidenceRoot, facts)` → `{ ok: true, records, policySha256, authorization, archiveSha256, archivePinMode }` または `{ ok: false, records, step, rules }`。常に `executionPermission NOT_GRANTED`。
- 固定順序：POLICY → AUTHORIZATION_SCOPE → ROOTS → RUNTIME_ARCHIVE → TRUST_ANCHOR → WATCHDOG。最初の拒否で止まり、それ以降の fact は聞かない（遅延評価、各 fact は catch 付き）。規則 code は Harness の旧実装と同一。
- 拒否：origin 不明（`preflight_origin_unknown`）、facts port なし（`preflight_facts_unavailable`）、member 欠落・関数でない（`preflight_facts_malformed`）、内部例外（`preflight_internal_error`）。
- PRODUCTION：facts は production binding が発行したものだけ。発行者は存在しない（`PRODUCTION_PREFLIGHT_FACTS_BOUND = false`、集合に add する箇所なし）ため、TEST facts を含むどの object でも POLICY で `production_preflight_facts_not_bound`。何も聞かない。
- Harness：旧 POLICY〜WATCHDOG の実装を削除し、この関数の records をそのまま記録する（同じ判断であることを動的試験で比較）。
- Orchestrator：PRODUCTION origin のとき、不変の PRODUCTION_PRECONDITION の直後、DEADLINE / EXECUTION_BINDING / registry / ledger / staging / file / clock / observation より前に `PRODUCTION_PREFLIGHT` 段として呼ぶ。追加は除去可能な 5 ブロックだけ（import、stage 名、`preflightFacts?` 型、`preflightFacts: undefined`、呼び出し）。除去すると a79bbbb の bytes に戻る（`wp-d-readiness-boundary.test.ts` で検証）。
- 区別（HD-0036-B1-A1 §4）：純粋な判断は動的に検証済み。orchestrator 内の呼び出し順序は静的に検証済み。将来 Production Entry が有効化された場合の実到達性は **NOT_PROVEN**（PRECONDITION が先に必ず拒否する）。B2 の受入条件として動的検証が必要。
- 残る設計課題（B2）：本番の evidence root は run request に含まれない。orchestrator 側の呼び出しは `undefined` を渡すため、facts が結線されても ROOTS で拒否する。B2 で request に含めるか、orchestrator 用の root 集合を決める。

### 2.2 A10 Audit Closure（P1-2）— `reference-probe-evidence-audit.ts`

- `journalCommandExpectation(outcome, ledgerRecords, execError)` → `{ required, uncertain }`。固定数ではなく、到達 stage と既存の command 生成契約から導出する：
  - preflight 通過（RUN_FINISHED、TIMED_OUT@CONTROLLER、REFUSED@CONTEXT_CHANGED、`execution_fence_sealed:` 付きの REFUSED@EXECUTION_FENCE）→ `version`、`list`。
  - REFUSED@PREFLIGHT：`lima_version_not_2_2_1` → `version`、`leftover_trial_vm_present` → `list`。`version_*` / `list_*`（開始したか不明）→ uncertain。host check だけの拒否 → なし。
  - TIMED_OUT@PREFLIGHT、時点不明の EXECUTION_FENCE、EXECUTION_ERROR → uncertain。
  - ledger：`RESOURCE_CREATED`（create の終了コード 0 の後にだけ書かれる）→ `list`、`create`。作成済み VM の `DELETE_VERIFIED` → `list`、`delete`。intent のみ・作成失敗は何も要求しない。
- A10：必須形式の欠落は FAIL（`journal_required_command_missing:<form>`）。command が 0 件で必須がある場合はさらに `executed_without_journal_commands`。0 件で必須がなく uncertain の場合は NOT_PROVEN（`journal_empty_execution_uncertain`）。stage が backend より前の拒否と host check の拒否は、空の journal が正当（FAIL にしない）。
- 基準時点での再現（変更前、54d1f82 の export。throwaway の git と node_modules を /tmp に置いて実行）：RUN_FINISHED の run の journal を空にし（chain 整合）、manifest を再封印すると、A10 は **PASS**（reasons なし）、全体は A5 の NOT_PROVEN だけだった。変更後は FAIL。
- Executable Identity：`expected.limaExecutableIdentity`（任意）に、`reference-probe-executable-identity.ts` が発行した assessment を渡せる。その FAIL 規則は A10 FAIL、それ以外は NOT_PROVEN。発行されていない値は `lima_executable_identity_not_issued`。開始対象の同一性が NOT_PROVEN のため、command を含む journal で A10 が PASS になることはない。既存の HD-0036-A3 規則（REQUEST_DECLARED、TRUSTED_INDEPENDENT の読み替え）は不変。

### 2.3 Lima Executable Identity core — `reference-probe-executable-identity.ts`（新規）

- `LIMA_EXECUTABLE_PIN: LimaExecutablePin | null = null`（未承認）。`TRUSTED_EXECUTABLE_IDENTITY_ISSUANCE_AVAILABLE = false`。
- `assessLimaExecutableIdentity({ pin, observation, runnerUid })` → verdict `FAIL` / `NOT_PROVEN` だけ。`provenance`、`startTargetIdentity` は NOT_PROVEN、`observation SELF_REPORTED`、`trustedIndependent false`。
- 観測（plain data のみ。一度だけ複製し、getter・関数・余分な key は無効）：path、real path、file の (dev, ino, size, mode, uid, mtimeNs, ctimeNs)、symlink、SHA-256、`/` から親までの先祖、各起動の直前・直後の file facts（`startChecks`）。
- FAIL：symlink または path ≠ real path、通常の実行ファイルでない、group / other の書き込み権、先祖の symlink・非ディレクトリ・group / other の書き込み権、起動の前後で file facts が変化、候補 pin との digest / size の不一致。
- NOT_PROVEN（常に）：`executable_observation_self_reported`、`start_target_identity_not_proven`、`lima_executable_pin_not_approved`（pin が承認済み source 定数でない。現在は null）。条件付き：Runner の uid で置き換え可能、先祖の連鎖の欠落、起動時の照合なし、uid 不明、pin の形式違反、観測の形式違反。
- 候補 pin は整合性の確認にしか使わない。WeakSet で発行しても「この module が計算した」ことしか意味しない。
- Node.js は path で起動するため、照合した file と OS が実行する file の同一性は保証できない（残留 NOT_PROVEN。root 所有での設置は優先候補だが、B1 では実装しない）。Node runtime archive の真正性とは別の問題として扱う。

### 2.4 Watchdog Capability / Ownership — `reference-probe-watchdog-driver.ts`、`reference-probe-watchdog-ownership.ts`（新規）

- Fake はデータ駆動：HD-0036-B1-A2 以降、`issueFakeWatchdogOperations(scriptJson)` は最大 16 KiB の JSON 文字列だけを受け付ける（文字数と UTF-8 の byte 数の両方で上限を確認）。この module 内で parse し、11 個の固定 key、primitive の値、既知の操作名だけからなる `unavailable`（8 件以下）という閉じた schema を検証する。文字列 primitive 以外（object、Proxy、関数、String object）は typeof だけで拒否し、入力のどの property も読まない。そのため trap、getter、callback は一度も実行されない。B1 時点の descriptor 複製（copyScript）は削除した。内部の関数はこの module が組み立てる。`fakeWatchdogCalls(ops)` は呼び出し記録の複製。
- origin：Fake は TEST。PRODUCTION の ops は存在せず発行できない。driver は自分が発行していない port を REFUSED にし、view の origin が TEST 以外なら `capability_origin_mismatch`（現状は到達不能。静的に固定）。
- Ownership：state の `ownership` を廃止し、`ownershipView` にした。state に `ownership` があれば REFUSED（`caller_supplied_ownership_refused`）。view が未発行・複製・自己申告なら Human Gate（`ownership_view_not_verified`）。別 run・別 VM なら Human Gate（`ownership_view_mismatch`）。どれも port を聞く前、Signal 要求の前に判定する。VM 段の residue 判断は `view.ownership` を使う。
- `deriveVerifiedOwnershipView({ origin, registryText, ledgerText, journalText, runId, vmName, nonceDigest })`：
  - VERIFIED：3 つの chain が replay でき、registry がこの run をこの nonce で 1 回だけ登録し、ledger がこの run のものでこの VM しか名指さず、journal のすべての command が既存形式でこの VM を名指す。ownership は ALL_RESOLVED_PER_JOURNAL / NONE_RECORDED / UNCONFIRMED。`authenticity` と `consistentRewrite` は NOT_PROVEN。
  - REFUSED：別 run、別 VM、別 nonce、PRODUCTION（`production_ownership_view_not_bound`）、不明な origin、形式違反の request。
  - HUMAN_GATE：record の欠落、chain の破損・torn tail、二重登録、未知の command、close 済み run に未解決の ownership、内部例外。
- Target authorization（HD-0036-B1-A2 P1）：TERM / KILL の要求の直前に `watchdogTargetBindingRules(view, { runId, vmName, session, pid })` を確認し、1 件でもあれば Human Gate（`watchdog_target_not_authorized`）にして要求しない。規則は次のとおり：view 未発行、run / VM の不一致、UNCONFIRMED、NONE_RECORDED（Runner の所有権の証明にならない）、view が名指さない session、journal が名指す pid（child process であって Runner ではない）または名指さない pid（run に結び付かない）。さらに常に `runner_identity_source_not_verified`（Runner の identity の独立した発行元はこの Scope に存在しない。`RUNNER_IDENTITY_SOURCE_AVAILABLE = false`）。試験の Runner は pid 4321、heartbeat session は 32 hex。journal の pid 777 は Controller が起動した child で、Controller session は 16 hex。777 の記録で 4321 の所有権は証明しない。この Scope では driver が Signal を要求することはない（HD-0036-B1-A2 が受け入れた fail-closed の結果）。TERM / grace / KILL / reap / group の遷移は純粋な判断 core（`decideWatchdogStep`）で試験する。KILL の後の観測経路は、その phase から始めて試験する。
- UNCONFIRMED の扱い（レビュー対象の判断）：driver が行動しうる段（すべての Signal 要求と、従来どおり VM 段）で Human Gate にする。heartbeat が生きている MONITORING は観測だけで続行する（要求なし）。実行中は child が動いているので journal は設計上 UNCONFIRMED になり、そこで止めると監視が成り立たないため。
- Phase と終了（HD-0036-B1-A3）：呼び出し側の phase は lifecycle の証拠ではない。driver が扱うのは MONITORING（lifecycle の主張なし）だけで、それ以外の phase（DONE を含む）は view と port より前に Human Gate（`phase_provenance_not_verified`）にする。不明な phase は `phase_invalid`、HUMAN_GATE は終端のまま。driver は DONE を返さない（`WATCHDOG_TERMINAL_EVIDENCE_AVAILABLE = false`）。残留が観測されなくても `no_vm_residue_observed` と `run_end_not_proven` の Human Gate になる。各 step は `runEnd NOT_PROVEN`。view の `ownershipScope` は `JOURNAL_CHILD_PROCESSES`、`runnerEnd` は NOT_PROVEN（NONE_RECORDED も ALL_RESOLVED_PER_JOURNAL も journal の child についての値であり、Runner の終了を示さない）。
- B4 初回の Watchdog は Runner 自身の観測を優先する（HD-0036-B1 §4）。自動 Signal と自動 VM 操作の Capability は実装していない。外部 Watchdog 自身の停止、Runner の監視不能、PID 再利用への対応は B2 以降の Human Gate 設計に残す。

### 2.5 Process Identity Record — `reference-probe-process-identity-record.ts`（新規）

- 形式 `reference-probe-process-identity/v1`：1 行 1 canonical JSON `{v, seq, runId, session, recordId, attempt, pid, pgid, startTimeToken, bootSessionId, prev, digest}`、SHA-256 の chain。別 artifact として提案するもので、writer は作らない。Ownership Journal v1 と Manifest v1 は変更しない。
- `nextProcessIdentityLine`（試験と将来の writer のための組み立て）、`parseProcessIdentityRecordText`、`bindProcessIdentityRecords({ recordText, journalText, runId })`。
- BOUND：journal で START_CONFIRMED になった record ごとに、同じ pid の identity が 1 件ずつある。NOT_PROVEN：identity の欠落・record なし、torn tail、journal を replay できない、boot session が行ごとに異なる。INCONSISTENT：chain / digest の破損、別 run、journal の起動に対応しない行、pid の不一致、pgid ≠ pid、重複。
- BOUND でも `signalEligible false`、`authenticity NOT_PROVEN`、`startTimeResolution ONE_SECOND`、`pidReuseWithinOneSecond NOT_PROVEN`。pid だけでは何も識別しない。

### 2.6 Evidence Store Port v2 — `reference-probe-evidence-store.ts`

- port v2：`openRoot(root) → { handle, root: {dev, ino} }`。以後の `exists` / `createExclusive` / `syncDirectory` / `readBack` は handle を名指す。`createExclusive` は `{ status: CREATED, bytesWritten, fileSync, file: {dev, ino} }` / `EXISTS` / `DISK_FULL`。`readBack` は `{ bytes, file, root }`。
- 状態遷移：EMPTY → ROOT_CHECKED（root 規則と open）→ RESERVED → WRITTEN → **FILE_SYNCED** → SYNCED（directory）→ VERIFIED → RECEIPTED。新しい終端は `FAILED_FILE_SYNC` と `FAILED_IDENTITY_MISMATCH`（遷移は全部で 23 件）。
- file sync と directory sync はそれぞれ独立した結果。どちらかが FAILED / NOT_SUPPORTED / 形式外なら Receipt を出さない。read back の root / file identity が open 時・作成時と違えば `root_identity_changed` / `file_identity_changed`。
- 既存の拒否規則（write once、exclusive create、disk full、partial write、read back、digest、root 規則、要求の検査）と残留・operator recovery は維持した。
- Receipt v2：`fileSync` / `directorySync` は `SYNC_REPORTED_BY_PORT`、`identity` は `ROOT_AND_FILE_IDENTITY_MATCHED_PER_PORT`、`authenticity NOT_PROVEN`、`durability NOT_PROVEN_ON_REAL_OS`。
- 実 Filesystem Writer は作らない。Node.js の path 基準 API で handle 相対の操作と TOCTOU 対策を満たせるかは B2 で決める（macOS では F_FULLFSYNC が Node.js から使えない）。

## 3. 試験（動的と静的を区別する）

| HD-0036-B1 §10 | 試験（file） | 種別 |
|---|---|---|
| 1 Harness を経由しない Production Entry の拒否 | `executeReferenceProbe` が PRODUCTION_PRECONDITION で拒否し、registry / staging の byte が変わらない（wp-d-production-preflight） | 動的 |
| 1' PRODUCTION_PREFLIGHT の位置 | precondition の後、registry・ledger・staging・file・clock・observation より前、呼び出しは 1 か所 | 静的 |
| 2 Preflight の欠測・例外 | 18 の拒否 case、遅延評価、Proxy の trap、PRODUCTION facts の拒否（wp-d-production-preflight） | 動的 |
| 3 実行済み・空 journal の A10 FAIL | journal を空にする / create だけ消す / version だけ消す（chain 再計算、manifest 再封印）（wp-d-evidence-audit） | 動的 |
| 4 正当な拒否・空 journal | host check の PREFLIGHT 拒否と STAGING 拒否は FAIL にならない、version 応答あり → FAIL、開始不明 → NOT_PROVEN、expectation の表（wp-d-evidence-audit） | 動的 |
| 5 未承認の Executable Identity | 整合した観測と候補 pin でも NOT_PROVEN、A10 は PASS にならない（wp-d-executable-identity、wp-d-evidence-audit） | 動的 |
| 6 Fake に関数を渡す | HD-0036-B1-A2：文字列以外 11 種（Proxy、String object、関数を含む）を trap 0 件で拒否し、不正な JSON・schema 違反・16 KiB 超（byte 数のみの超過を含む）16 種も拒否（wp-d-watchdog-driver） | 動的 |
| 7 caller-supplied ownership | REFUSED、port に何も聞かない（wp-d-watchdog-driver） | 動的 |
| 8 別 Run・別 VM の View | view の REFUSED 12 case・HUMAN_GATE 13 case（wp-d-watchdog-ownership）、driver の Human Gate（wp-d-watchdog-driver） | 動的 |
| 9 Identity Record の不整合 | INCONSISTENT 9 case、NOT_PROVEN 6 case（wp-d-process-identity-record） | 動的 |
| 10 File Sync・Directory Sync の失敗 | FAILED_FILE_SYNC 3 case、FAILED_SYNC 3 case、identity 不一致 3 case（wp-d-evidence-store） | 動的 |
| 11 TEST / PRODUCTION の混在 | PRODUCTION Preflight は TEST facts を拒否、未発行・複製 port の拒否、PRODUCTION view の拒否、view origin 検査 | 動的（origin 検査は静的） |
| 12 既存 6 件の journal 改ざん | `wp-d-p2-closure.test.ts`（変更なし）が通る | 動的・回帰 |
| 13 Golden・Human Gate・Production Refusal 不変 | check.test の B1 試験（フラグ、TRUSTED keys、LIMA pin、production-bindings なし）、production refusal 試験（変更なし） | 静的・動的 |

## 4. Mutation

（HD-0036-B1-A2 後の結果は第 8 節）

115 件を対象に、各 mutant の後で対象の試験を実行し、source の SHA-256 を元に戻した（全件で復元を確認）。

- 動的に検出：112 件（`--test-skip-pattern=^static` で static 試験を除外しても失敗する）。
- 静的にのみ検出：3 件。いずれも現状の入力からは到達できない多層防御。
  - P14：orchestrator の `PRODUCTION_PREFLIGHT` 拒否行（PRECONDITION が先に必ず拒否する）
  - D03：view の origin 検査（発行される view は TEST だけ）
  - O14：ledger の VM が 2 件以上（異なる resource id は異なる VM 名になり、他 VM 拒否が先に起きる）
- 生存：0 件。初回の生存 3 件は試験を追加して解消した。source は変えていない。
  - O10：ledger の破損 case を追加
  - S12：不正な file / root identity の case を追加
  - O14：静的 pin を追加
- 運用上の記録：初回の一括実行が 30 分の上限に達し、mutant P10 が source に残った。全 anchor の照合で検出し、元の 1 行に戻した。以後は per-test timeout を 60 秒にし、事前に取った backup との byte 一致を確認した。

## 5. NOT_PROVEN（この Scope では証明しない）

- 本番 Preflight の実到達性（B2 で動的検証が必要）。本番の facts port、evidence root。
- Watchdog の lifecycle provenance（どの phase に、どの検証済みの要求と観測で到達したか。再起動をまたいで）と run 終了の terminal evidence：存在しないため、B1 の driver は DONE に到達しない（HD-0036-B1-A3）。
- Watchdog の対象（Runner）の identity とその run との結び付き：独立した信頼できる証拠がないため、Signal 要求はすべて Human Gate（HD-0036-B1-A2）。
- Lima 実行ファイルの真正性と出所：pin 未承認、観測は自己申告、起動された file の同一性（TOCTOU）、root 所有での設置。
- Journal / Ledger / Registry / Identity Record の書き手の真正性：同じ利用者による chain 全体の整合的な書き換え（view と audit は検出しない）。
- Process Identity：開始時刻の 1 秒分解能、boot session の実値、Signal の到達と効果、外部 Watchdog の停止、Runner の監視不能。
- Evidence Store：実 OS での file / directory sync の永続性（macOS の F_FULLFSYNC）、handle 相対の操作、symlink / TOCTOU の防止（検出だけで防止はできない）、書き手の真正性。
- Runtime：実 archive、PGP の暗号学的検証。Clock の閾値。Measured Evidence（昇格しない）。

## 6. B2 への残課題

- Lifecycle Provenance（HD-0036-B1-A3）：永続的で信頼できる phase の証明方式（要求・観測の記録、再起動後の検証、書き手の真正性）と、run 終了の terminal evidence（Runner の終了、reap、process group の消滅、VM の残留なし。検証済みの Runner identity に結び付けたもの）。WeakSet による発行は、再起動後の状態や外部記録の証明にならない。
- HD-0036-B1-A2 §5 の必須受入条件：root handle を確実に close すること。close に失敗した場合の状態と Receipt の扱い。file sync と directory sync の順序。symlink・TOCTOU 対策。Runner の identity の独立した信頼証拠。
- Preflight の実到達性を動的に検証すること（受入条件）。本番の evidence root を run request に含めるか、orchestrator 用の root 集合を決める。production facts port を発行する場所（production-bindings）。
- Evidence Writer の実装方式（Node.js の API の制約、F_FULLFSYNC、TOCTOU の扱い）、ISOLATED 規則と IO Allowance の変更（別 Human Decision）。
- Lima の設置方式（root 所有）と `limactl_not_owned_by_user` 規則の扱い（P2-2）、`LIMA_EXECUTABLE_PIN` の値と出所、`share/lima` の取り扱い。
- Process Identity Record の writer と artifact role（Manifest v1 は変えないので、別入力か v2 かを決める）。
- 外部 Watchdog の停止、Runner の監視不能、PID 再利用、子 process（独立した pgid）と hostagent の残留に対する Human Gate 設計。Lima stop を導入するかは別の Decision。
- PRODUCTION の ownership view（実ファイルの読み取り）と、head digest の帯域外記録の手順。

## 7. 変更しなかったもの

`lima-command.ts`、`ownership-journal.ts`、`run-registry.ts`、`private-ledger-store.ts`、`reference-probe-evidence-manifest.ts`、gate、permit、Controller、`boundary.test.ts`、`wp-d-p2-closure.test.ts`、`reference-probe-production-refusal.test.ts`、`src/testing/`、`index.ts`、guest agent、Golden、Human Gate、すべての実行フラグ、`TRUSTED_REFERENCE_PROBE_KEYS`、`NODE_RUNTIME_PIN`、package.json、lockfile、CI workflow。

## 8. HD-0036-B1-A2 Independent Audit Closure

- 修正前の再現（654507f、Repository 外の script。試験と同じ合成 text を使用）：heartbeat が途絶えると、次のいずれの場合も Fake の Signal 要求に到達した（CONTINUE / SIGNAL_TERM）。
  - UNCONFIRMED（child 777 が実行中）
  - NONE_RECORDED
  - ALL_RESOLVED（journal の pid 777 と Runner の pid 4321 が異なる）
  - 整合的に書き換えた journal（pid 4321）

  また、Proxy の script が発行され、trap が 13 回実行された。修正後は同じ入力がすべて HUMAN_GATE / requested NONE になり、Proxy は trap 0 件で拒否される。
- 変更：`reference-probe-watchdog-ownership.ts`（`watchdogTargetBindingRules`、`RUNNER_IDENTITY_SOURCE_AVAILABLE`）、`reference-probe-watchdog-driver.ts`（Signal 要求前の binding 確認、JSON 文字列の Fake）、両 test。Policy、例外、ISOLATED 規則は変えていない。
- 試験：Human が指定した必須 Failure Case をすべて動的に試験した（UNCONFIRMED、NONE_RECORDED、別 run、別 VM、別 session、journal の pid と Runner の pid の不一致、Runner identity の出所が未検証、journal・registry・ledger の整合的な書き換え）。driver test と ownership test の双方に置いた。既存の Signal 系 case は、port の Signal 応答に到達する前に Human Gate になることを確認する形に強化した（削除した case はない）。
- Mutation：126 件。B1 の 115 件から copyScript 関連の 7 件を除き、JSON parser の 8 件、binding 呼び出しの 2 件、binding 規則の 8 件を加えた。全件を検出した。123 件は動的に検出（static 試験を除外しても失敗）、3 件は静的にのみ検出（P14、O14、D03。理由は第 4 節）。生存 0 件。source の byte は事前の backup と一致した。

## 9. HD-0036-B1-A3 Watchdog Terminal State Integrity Closure

- 修正前の再現（e4725fb、Repository 外の script。合成 text は試験と同じ）：
  - 初期 DONE は、view が検証済みでも、なくても、偽造でも、view を確認する前に DONE として返った。
  - GROUP_CHECKED を直接与え、VM・directory・hostagent をすべて ABSENT にすると、ALL_RESOLVED でも NONE_RECORDED でも DONE（`no_vm_residue_reported`）になった。
  - KILL_REQUESTED を直接与えると REAP_CHECKED へ、REAP_CHECKED を与えると GROUP_CHECKED へ、先行する証拠なしに進んだ。
  - 不明な phase は修正前から `phase_invalid` だった。

  修正後は、すべて HUMAN_GATE になる。requested NONE、vmOperation NONE、osOperationsPerformed 0、state.phase HUMAN_GATE、runEnd NOT_PROVEN で、port には何も聞かない。
- MONITORING：UNCONFIRMED でも heartbeat が正常なら読み取り専用で続行する（decision NONE、phase MONITORING、聞くのは clock・heartbeat・identity だけ）。heartbeat が途絶えたら Human Gate（要求なし）。
- DONE の新しい判定条件：信頼できる lifecycle provenance と terminal evidence の両方が必要。この Scope には存在しないため、DONE は返らない。driver 内に DONE を返す箇所は 1 つだけ残り、`WATCHDOG_TERMINAL_EVIDENCE_AVAILABLE`（false）の切り替えの後ろにある。
- 試験：Human が指定した必須 Failure Case をすべて動的に試験した（DONE を 5 種の view で、不正な phase を 7 種、GROUP_CHECKED を ABSENT / NONE_RECORDED / ALL_RESOLVED で、KILL_REQUESTED、REAP_CHECKED、UNCONFIRMED の正常・途絶、監視中に副作用がないこと、A2 の Signal 拒否と Proxy 拒否）。以前の DONE の期待値を Human Gate に変えた。VM 段の理由（残留の種類）は residue 関数で、reap / group の理由は判断 core で試験する。削除した試験はない。
- Mutation：136 件（既存 126 件はすべて残し、削除・置換したものはない。新規 10 件）。全件を検出した。130 件は動的に検出。6 件は静的にのみ検出：P14、O14、D03（第 4 節）、D05（VM 段の ownership 引数。A3 で VM 段に到達しなくなった）、D23 と D24（DONE の判断と terminal の切り替え。phase gate の後ろにあり到達しない）。DONE の自己申告（D18、D22）と GROUP_CHECKED の直接指定（D18、D19、D20、D22）の mutant は動的に検出した。生存 0。source の byte は事前の backup と一致した。
