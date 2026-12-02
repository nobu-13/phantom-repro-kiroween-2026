# WP-D Production Binding B2-P1 実装設計と記録（HD-0036-B2-P1、コードのみ）

- 承認：HD-0036-B2-P1（docs/design/core/stage2/decisions/HD-0036-B2.md）。設計入力は HD-0036-B2-D0（作業セッションでの回答。Repository 文書ではない）で、その Architecture C（Human Gate 中心）を条件付きで採用した。
- 対象：Lifecycle、Runner Identity、lifecycle から phase を導く Watchdog step、Evidence Store Port v3、Lima 実行ファイルの ROOT_OWNED 配置判定。すべて純粋な判断コード、注入 Port、plain-data Fake、試験。
- 対象外：B2-P2（実 Evidence Writer、Production Facts Adapter）、B2-P3（Production Binding の結線）、B3、B4。実 OS 操作、Signal、Lima、VM、実 Filesystem Writer、Native Helper、Clock 実測、Trust Anchor 登録、鍵生成。
- 状態：executionPermission NOT_GRANTED、executionStatus NOT_RUN、verdict NONE。S6 NOT_REVIEWED、Gate1 PENDING_HUMAN_VERIFICATION、Gate2 NOT_COMPLETED、Gate3 NO-GO。

## 1. 共通の不変条件

1. 外部 Watchdog は観測と Human Gate の判定だけを行う。Signal、VM 操作、Cleanup、自動 Recovery、DONE の経路を持たない。
2. 呼び出し側が渡した phase や状態は Lifecycle Evidence として扱わない。phase は記録の replay から導く。
3. 同一 uid が書いた記録は、整合的に全体を書き換えられる。chain の整合は真正性ではない（authenticity / consistentRewrite NOT_PROVEN）。
4. 記録や観測は、Signal、VM 操作、DONE を許可する根拠にならない。どの入力でも signalAuthority は NONE。
5. 閾値（監視上限）に組み込み値はない。未承認の値は PROVISIONAL_NOT_VERIFIED として扱い、安全とは主張しない。
6. Fake Port の成功は実 OS の結果ではない（osResult PORT_REPORTED_NOT_REAL_OS、durability NOT_PROVEN_ON_REAL_OS）。

## 2. モジュール別の責務と障害時の挙動

### 2.1 Lifecycle core — `reference-probe-lifecycle.ts`（新規）

- 保存形式（契約だけ）：`<evidenceRoot>/lifecycle/<runId>/<seq 10桁>.json`、1 event 1 file、write once。Directory の作成も Writer もない（`LIFECYCLE_WRITER_BOUND = false`）。
- Event v1（closed schema）：`{v, seq, runId, nonceDigest, watchdogSession, runnerSession, bootSessionId, event, reasons, heartbeatSeq, watchdogMonoMs, prev, digest}`。canonical JSON には null がないため、未束縛の Runner session は `UNBOUND`、heartbeat seq がない event は `-1`。
- event は 4 種だけ。WATCH_STARTED（seq 0 だけ）、HEARTBEAT_ADVANCED（Watchdog 自身の時刻で heartbeat seq の前進を見た）、HUMAN_GATE_OPENED（終端。別 session が書けるのはこれだけ）、WATCH_STOPPED（終端。停止が記録されたことだけを表す。承認された operator が停止したことも、run の終了も意味しない。HD-0036-B2-P1-A1 以降、どの step も発行しない）。
- Heartbeat v1 には終了宣言がない（コードで確認した。フィールドは v, runId, session, seq, monotonicMs, prev, digest だけ）。そのため RUNNER_END_OBSERVED は v1 に存在せず（`RUNNER_END_DECLARATION_AVAILABLE = false`）、その名前の event は unknown として Human Gate になる。Heartbeat v1 は変更していない。
- replayLifecycle の phase：NOT_STARTED、MONITORING、HUMAN_GATE（終端）、END_OBSERVED_PENDING_HUMAN。DONE はない。
- Human Gate になるもの：欠落（gap、先頭の欠落）、重複、順序違反、torn / 部分書き込み、digest や prev の不一致、unknown event、終端後の event、WATCH_STARTED が先頭以外、run / nonce / boot session / Watchdog session / Runner session の不一致、Watchdog 自身の時刻の後退。
- decideLifecycleStart：MONITORING へ進めるのは「空の記録で、run がまだ登録されていない」初回起動だけ。open / closed / 不明な run で記録がない、MONITORING の記録の再起動（同じ session でも別 session でも）、WATCH_STOPPED 後の再起動、Human Gate 後の再起動、boot session の変化は、すべて Human Gate。replay できる記録なら HUMAN_GATE_OPENED をデータとして返し（APPEND_EVENT_RETURNED）、既に Gate なら ALREADY_RECORDED、壊れた記録には追記できないので NOT_RECORDABLE（毎回同じ判定で Gate になる）。
- 限界：GENESIS からの整合的な書き換えは検出できない。帯域外の digest も PROVEN ではない（outOfBandDigest NOT_PROVEN）。

### 2.2 Runner identity core — `reference-probe-runner-identity.ts`（新規）

- 4 つの対象を区別する（PROCESS_SUBJECTS）：RUNNER（heartbeat の session、自己申告）、CONTROLLER_CHILD（ownership journal と Process Identity Record）、PROCESS_GROUP（子の pgid = pid）、HOSTAGENT（VM 名と専用 LIMA_HOME だけ）。
- Process Identity Record との違い：Record の BOUND は「確認済みの子の起動ごとに identity 行が 1 件ある」ことであり、Runner については何も言わない（processIdentityRecordScope / journalScope CONTROLLER_CHILD_PROCESSES）。
- assessRunnerIdentity の結果は INCONSISTENT か NOT_PROVEN だけ。INCONSISTENT：claim の形式違反、別 run、heartbeat の session と不一致、journal や Record の子の pid / group、観測が GONE / pid 再利用 / 別 boot / 開始時刻・pgid・pid の不一致。NOT_PROVEN（常に）：自己申告または呼び出し側の申告、独立した信頼できる出所がない（`RUNNER_IDENTITY_SOURCE_AVAILABLE` false のまま）、開始時刻 1 秒分解能、pid 再利用を排除できない、観測は snapshot。
- signalAuthority は常に NONE（`signalAuthorityFor` はどの入力でも NONE）。claim は canonical JSON で snapshot するため、accessor は実行されない。

### 2.3 Watchdog driver — `reference-probe-watchdog-driver.ts`（driveWatchdogLifecycleStep を追加）

- phase は記録の replay から導く。入力に `phase` があれば、値に関係なく Human Gate `phase_provenance_not_verified`（port には何も聞かない）。`ownership` は従来どおり REFUSED。
- 順序（HD-0036-B2-P1-A1 で改訂）：入力の形式 → replay → 終端の扱い（HUMAN_GATE は ALREADY_RECORDED、記録済みの WATCH_STOPPED は Human Gate・NOT_RECORDABLE）→ 記録の Watchdog session と一致 → 停止要求（true は常に Human Gate）→ ownership view（発行済み、TEST、同じ run、同じ nonce。UNCONFIRMED は読み取り専用の監視で許す）→ 監視上限 → 時計 → boot session → heartbeat。
- liveness：heartbeat の seq が前進したかを、Watchdog 自身の monotonic 時刻（記録の HEARTBEAT_ADVANCED）で判定する。heartbeat 内の Runner の monotonicMs は比較しない。
- Human Gate：heartbeat の停滞（stall 上限）、消失、torn、不正、seq の後退、session の変化、時計が読めない / 記録より前（rollback 疑い）、観測間隔の超過（suspend または observer 停止の疑い）、監視期間の超過、event 予算の枯渇、boot session の変化・読めない、ownership view の未検証・不一致。
- 監視上限（MonitoringLimits）：heartbeatStallMs、maxObservationGapMs、maxMonitoringMs、maxHeartbeatEvents、basis DESIGN_ASSUMPTION。JSON 文字列だけを受け付ける（accessor や Proxy の trap は実行されない）。組み込み値も承認値もない（`APPROVED_MONITORING_LIMITS = null`）。MEASURED は拒否、欠落は Human Gate、結果は PROVISIONAL_NOT_VERIFIED。
- 残るリスク（NOT_PROVEN）：整合的に偽造され前進し続ける heartbeat は監視を続けさせる（heartbeatAuthenticity NOT_PROVEN）。その遅延の上限は maxMonitoringMs と event 予算で、値は未承認（detectionDelay NOT_PROVEN）。host の sleep 中に observer の monotonic が進むかは未測定（clockTrust NOT_PROVEN）。
- 出力は常に requested NONE、vmOperation NONE、osOperationsPerformed 0、signalDelivery NOT_PROVEN、runEnd NOT_PROVEN、writer NOT_CALLED。追記する event（HEARTBEAT_ADVANCED、HUMAN_GATE_OPENED。HD-0036-B2-P1-A1 以降 WATCH_STOPPED は発行しない）はデータとして返すだけ。
- Fake port：読み取り専用の `bootSessionText` を追加（pid を名指さずに boot session を読むため）。`unavailable` は同じ名前の重複を拒否する。B1 の driveWatchdogStep の挙動は変えていない。

### 2.4 Evidence Store Port v3 — `reference-probe-evidence-store.ts`（v2 は不変）

- 固定順序：EMPTY → ROOT_OPENED → ENTRY_ABSENT → CREATED（regular、link 1、Runner の uid、0600、root と同じ device）→ WRITTEN → FILE_SYNCED → FILE_CLOSED → DIR_SYNCED → READ_BACK（新しい handle で読み、その close、読んだ handle の file と名前の entry の identity、digest と size）→ ROOT_REVERIFIED（handle と path が開いた root のまま）→ ROOT_CLOSED → RECEIPTED。
- 失敗状態（個別）：FAILED_FILE_CLOSE、FAILED_READBACK_CLOSE、FAILED_ROOT_CLOSE のほか、REFUSED_REQUEST / ROOT / EXISTS / PRODUCTION、FAILED_CREATED_ENTRY_INVALID、DISK_FULL、PARTIAL_WRITE、FILE_SYNC、DIR_SYNC、READBACK、IDENTITY_MISMATCH、DIGEST_MISMATCH、ROOT_IDENTITY、PORT_ERROR。
- Close：開いた handle はそれぞれ 1 回だけ close を試す（失敗経路でも、port の答えが不正な形でも）。close は繰り返さない（descriptor が再利用されている可能性があるため）。FAILED は CLOSE_FAILED、それ以外の答えや throw は CLOSE_UNKNOWN。
- Receipt v3 は RECEIPTED のときだけ発行する。つまり file、read back、root の 3 つの close が CLOSED と答えた後だけ。closes FILE_READBACK_AND_ROOT_CLOSED_PER_PORT、osResult PORT_REPORTED_NOT_REAL_OS、authenticity NOT_PROVEN、durability NOT_PROVEN_ON_REAL_OS。PROCESS_CRASH_SURVIVABLE のような表記は使っていない。
- root を開いた後の失敗はすべて recovery OPERATOR_REQUIRED、retry NONE、cleanup NONE。部分書き込みと disk full は residue PARTIAL_POSSIBLE。
- 本番入口 `storeEvidenceArtifactV3Production` は常に REFUSED。node:fs、openat、Native Helper、Directory の作成、実ファイルの sync は使っていない。

### 2.5 ROOT_OWNED 配置 — `reference-probe-executable-identity.ts`（assessLimaExecutableRootPlacement を追加）

- 結果は FAIL か NOT_PROVEN だけ。placement は ROOT_OWNED_AS_OBSERVED / NOT_ROOT_OWNED / UNKNOWN（観測どおりという意味で、証明ではない）。
- FAIL：file または祖先が root 所有でない、Runner の uid で置換できる、Runner が root で動く、symlink、path ≠ real path、通常の実行ファイルでない、group / others が書ける、祖先が directory でない、起動前後の照合で変化、候補 pin と digest / size が違う。
- NOT_PROVEN（常に）：観測は自己申告、起動される file の同一性（start_target_identity_not_proven）、path 起動の TOCTOU、root / 管理者による置換、配布元の真正性、pin 未承認（`LIMA_EXECUTABLE_PIN` は null）。
- A10 の入力ではない（audit が使うのは従来の assessLimaExecutableIdentity だけ）。既存の Lima host check（lima-host-checks.ts）は変更していない。

## 3. 試験（動的と静的を区別する）

| 項目（HD-0036-B2-D0 第14節、HD-0036-B2-P1 第10節） | 試験 | 種別 |
|---|---|---|
| L1 呼び出し側の phase（DONE、GROUP_CHECKED、KILL_REQUESTED、MONITORING など 8 種） | Human Gate、port に何も聞かない（wp-d-watchdog-driver） | 動的 |
| L2 記録のない open / closed / 不明の run | Human Gate、Gate event を返す（wp-d-lifecycle） | 動的 |
| L3〜L5 torn / 部分書き込み / 空 / 2 件連結、gap、先頭欠落、重複、順序、chain、digest | Human Gate、修復しない（wp-d-lifecycle） | 動的 |
| L6 Human Gate 後・WATCH_STOPPED 後の event、WATCH_STARTED の重複 | Human Gate（wp-d-lifecycle） | 動的 |
| L7 Watchdog の再起動（同じ session / 別 session） | Human Gate、追記した Gate が replay される（wp-d-lifecycle） | 動的 |
| L8 boot session の変化 | Human Gate、Gate event は記録の boot session を保つ（wp-d-lifecycle、driver） | 動的 |
| L9 run / nonce / Watchdog session / Runner session の不一致 | Human Gate（wp-d-lifecycle、driver） | 動的 |
| L10 unknown event（DONE、SIGNAL_INTENT、REAP_OBSERVED、GROUP_CHECKED、KILL_REQUESTED、RUNNER_END_OBSERVED） | Human Gate（wp-d-lifecycle） | 動的 |
| L11 / 10.2 整合的な偽造記録 | 4 phase のどれかだけ。Signal、VM 操作、DONE なし（wp-d-lifecycle、driver） | 動的 |
| L12 / 10.6 終了宣言 | Heartbeat v1 のフィールドを確認、RUNNER_END は schema にない（wp-d-lifecycle） | 動的 |
| 10.1 Human Gate 後 | どの観測でも MONITORING に戻らない（driver） | 動的 |
| 10.3 偽造された前進する heartbeat | CONTINUE、heartbeatAuthenticity / detectionDelay NOT_PROVEN（driver） | 動的 |
| 10.4 時計が読めない、rollback、suspend（観測間隔）、監視期間、event 予算 | Human Gate、heartbeat を読まない（driver） | 動的 |
| 10.5 監視上限の欠落・MEASURED・不正・object・Proxy | Human Gate、観測しない、trap 0 回（driver） | 動的 |
| I1〜I6 Runner identity | 子の pid / group、session、別 run、GONE / 再利用 / 別 boot / 開始時刻 / pgid、未検証の出所（wp-d-runner-identity、wp-d-watchdog-ownership） | 動的 |
| 10.7 / 10.8 File / Read back / Root の close 失敗・不明・throw | Receipt なし、close は各 1 回、OPERATOR_REQUIRED（wp-d-evidence-store） | 動的 |
| 10.9 / S 系 disk full、部分書き込み、sync、作成した entry の不正、read back、identity、root の変化 | 各失敗状態、retry / cleanup NONE、開いた handle は 1 回 close（wp-d-evidence-store） | 動的 |
| X 系 ROOT_OWNED 配置 | 一致しても NOT_PROVEN、16 種の FAIL、欠落は NOT_PROVEN（wp-d-executable-identity） | 動的 |
| 10.10 DONE / Signal / VM 操作の到達不能性 | 5 view × 5 記録 × 4 観測 × 2 停止の全組み合わせで要求・操作なし（driver） | 動的 |
| 10.11 Golden、Human Gate、Production Refusal | 全回帰（第 5 節）と check.test の定数照合 | 動的＋静的 |
| static | lifecycle に DONE / writer / fs / clock がない、step が Signal・VM・Runner monotonic を読まない、identity core に signal 経路がない、配置判定が file を読まない、既存 host check が不変 | 静的 |

各試験で、判断結果、理由、requested、vmOperation、osOperationsPerformed、phase、runEnd（Store は state、handles、receipt、recovery、retry、cleanup）を確認した。削除・緩和した試験はない。

## 4. Mutation

対象を 1 件ずつ変更し、対象の試験を実行し、source を元の byte に戻した（各 mutant の後に SHA-256 を照合。中断なし）。動的検出は `--test-skip-pattern=^static` で static 試験を除外して判定した。

- 既存の 136 件（HD-0036-B1〜A3）：すべて継続し、削除・置換したものはない。22 件は B2-P1 の追加コードが同じ行を含むため anchor が 2 回現れる。B1 のコード（各ファイルの `// --- HD-0036-B2-P1` 節より前）にある 1 回目に適用したことを機械的に確認した。結果は 129 件を動的に検出、7 件は静的にのみ検出（P14、O14、D03、D05、D23、D24 は B1 と同じ理由。D13 は新たに静的のみ：fake の unavailable 一覧で重複を拒否する規則を加えたため、長さの上限はどの動的入力も拒否しない等価 mutant になった。上限は多層防御として残し、静的に固定）。
- B2-P1 の新規 109 件（Lifecycle 31、Runner identity 16、Watchdog step 28、Port v3 26、配置 8）：108 件を動的に検出、1 件は静的にのみ検出（N01：`RUNNER_IDENTITY_SOURCE_AVAILABLE` が false の間は到達しない矛盾検出）。
- 初回の生存 7 件の扱い：L11、L32、W23 は試験を追加して検出（別 session の Gate が最後でない記録、heartbeat 前に Runner session を名乗る event、別 run の ownership view）。L29 と N16 は冗長なコードを削除し mutant も外した（unknown event の判定は fieldsValid に含まれていた。Controller session と Runner session は形式が異なり一致し得ない）。W24 はコードを同値に簡約し、mutant を付け直して検出。N01 は静的に固定。
- 合計 245 件、生存 0。最終 source は事前の backup と byte 一致した。

## 5. 全回帰

Repository のルートで実行した（macOS、Node.js v26.8.1、Kiro の作業 shell。実 OS 操作、Lima、VM、Network はなし）。すべて終了コード 0。

| コマンド | 結果 |
|---|---|
| `npm run typecheck` | PASS |
| `npm test` | node 1585 / 1585 PASS（基準 3e3d4a4 は 1559、+26）、vitest 438 / 438、candidate-generator 80 / 80 |
| `node tools/prep/check.mjs` | PREP_STATIC_OK checks=95 |
| `node --test tools/prep/check.test.mjs` | 202 / 202 PASS |
| `node tools/prep/ci.mjs` | PREP_CI_ENTRY_OK |
| `npm run test:b2-entry` | 155 / 155 PASS |
| `npm run test:b1` | 107 PASS、2 skipped（基準と同じ）、0 fail |
| `git diff --check` | 差分なし |

Golden、Human Gate、Production Refusal の試験は `npm test` に含まれ、すべて PASS。変更したファイルは HD-0036-B2-P1 第 8 節の 20 件だけで、Git 管理外の既存ファイルは触っていない。

## 6. NOT_PROVEN（この Scope では証明しない）

- Lifecycle / Journal / Heartbeat の書き手の真正性。同一 uid による GENESIS からの整合的な書き換え。帯域外 digest。
- 整合的に偽造された heartbeat による Human Gate の遅延（上限は未承認の maxMonitoringMs と event 予算）。
- 監視上限の値（未承認、PROVISIONAL_NOT_VERIFIED）。sleep 中の observer monotonic の挙動。
- Runner の identity とその run との結び付き（独立した出所がない）。pid 再利用、開始時刻 1 秒分解能。Signal は存在しない。
- Evidence Store の実 OS での挙動：close、sync、directory sync の効果、F_FULLFSYNC、handle 相対の操作、symlink / TOCTOU の防止、書き手の真正性。
- Lima 実行ファイル：起動される file の同一性、path 起動の TOCTOU、root / 管理者による置換、配布元、pin。
- 本番 Preflight の実到達性、本番 evidence root、production facts（B2-P3）。

## 7. B2-P2 への設計課題

- 実 Evidence Writer（Node.js 単独）を Port v3 に結ぶ：open(root, O_RDONLY|O_DIRECTORY|O_NOFOLLOW)、O_CREAT|O_EXCL|O_NOFOLLOW 0600、fstat の照合、writeSync の全量、fsyncSync、closeSync を 1 回、ディレクトリ fd の fsyncSync、新しい fd での読み戻し、root の再照合、root fd の close。node:fs の IO Allowance 追加は別 Human Decision（boundary.test.ts の変更は Verifier / 契約の変更として別レビュー）。
- tmp 上の実 FS 試験の可否（別 Human Decision）。macOS での directory fsync の効果と F_FULLFSYNC がないことの記録（実測は別承認）。
- Lifecycle event の書き込み：1 event 1 file の write once を Writer で実現する。Directory `<evidenceRoot>/lifecycle/<runId>/` の作成者と時点（run 登録前）を決める。torn の扱い（修復しない）を Writer 側でも守る。
- Heartbeat の Writer：1 行を 1 回の write で書く（torn tail を transient にしない）。終了宣言を入れるなら heartbeat v2 として別 Decision（v1 は不変）。
- Production Facts Adapter（読み取り専用の lstat / fstat / realpath）と、boot session の読み取り方法（child_process は禁止のまま）。
- 監視上限の値と根拠（実測は別承認）。帯域外 head digest の記録手順（Human Final Review）。
- ROOT_OWNED 配置の実際の設置先、Reference Probe 経路の host check をどう切り替えるか（既存規則の変更として Human Decision）、`LIMA_EXECUTABLE_PIN` の値と配布元。

## 8. 変更しなかったもの

`lima-command.ts`、`lima-host-checks.ts`、`reference-probe-heartbeat.ts`、`reference-probe-watchdog.ts`、`reference-probe-watchdog-ownership.ts`、`reference-probe-process-identity*.ts`、`ownership-journal.ts`、`run-registry.ts`、`private-ledger-store.ts`、`reference-probe-evidence-manifest.ts`、`reference-probe-evidence-audit.ts`、`reference-probe-production-preflight.ts`、orchestrator、harness、gate、permit、Controller、`boundary.test.ts`、`reference-probe-c5c6-boundary.test.ts`、`src/testing/`、`index.ts`、guest agent、Golden、Human Gate、すべての実行フラグ、`TRUSTED_REFERENCE_PROBE_KEYS`、`NODE_RUNTIME_PIN`、package.json、lockfile、CI workflow。

## 9. HD-0036-B2-P1-A1 Lifecycle Monitoring Integrity Closure

### 9.1 修正前の再現と修正後

Repository 外の script（合成 text、何も書かず何も起動しない）で、2cf26a4 と修正後に同じ入力を与えた。

| 入力 | 2cf26a4 | 修正後 |
|---|---|---|
| 同じ run id で別 nonce の検証済み view | CONTINUE、HEARTBEAT_ADVANCED | HUMAN_GATE `ownership_view_nonce_mismatch`、Gate を記録、port に聞かない |
| `stopRequested: true` | PENDING_HUMAN、WATCH_STOPPED を発行（`watch_stopped_by_operator`） | HUMAN_GATE `operator_stop_not_authorized` + `run_end_not_proven`、HUMAN_GATE_OPENED を返す、WATCH_STOPPED なし、port に聞かない |
| WATCH_STOPPED で終わる記録 | PENDING_HUMAN（`watch_stopped`） | HUMAN_GATE（`operator_stop_authorization_not_verified`、`run_end_not_proven`、`watch_stop_recorded`）、NOT_RECORDABLE |
| maxHeartbeatEvents 100000 / 99999 | 受理 | `monitoring_limits_invalid` |
| WATCH_STARTED + 99 999 heartbeat event の記録 | replay は MONITORING、Gate は NOT_RECORDABLE | replay で HUMAN_GATE `lifecycle_record_capacity_exceeded`、NOT_RECORDABLE（成功扱いしない） |
| WATCH_STARTED + 99 998 heartbeat event の記録 | Gate を記録できる | Gate を 100 000 件目（0000099999.json）として記録できる |

### 9.2 変更

- Nonce の結合：`driveWatchdogLifecycleStep` は view の run id に加えて `view.nonceDigest = input.nonceDigest` を要求する。限界の確認と全 port の前に判定する。発行済み view は TEST の証拠のままで、PRODUCTION 起源は従来どおり REFUSED。本番の信頼証拠には昇格しない。VM 名の独立した結合（step に VM の入力がない）は B2-P3 の設計課題。
- 停止：`OPERATOR_STOP_AUTHORIZATION_AVAILABLE = false`。呼び出し側の boolean は operator の承認ではないので、`stopRequested: true` は ownership view と全 port の前に Human Gate。step は WATCH_STOPPED を発行しない（経路を削除した。定数で止めているのではない）。記録済みの WATCH_STOPPED は「停止が記録された」だけで、承認の証明にも終了の証明にもならない。step の outcome から PENDING_HUMAN を除いた。将来の Operator Stop Authorization は B2-P3 以降の別 Human Decision。
- Event 予算：`LIFECYCLE_RESERVED_EVENTS = 2`（WATCH_STARTED と終端 event 1 件）、`MAX_LIFECYCLE_HEARTBEAT_EVENTS = 99 998`。maxHeartbeatEvents はこれを超えると拒否。これを超える heartbeat event を持つ記録は Human Gate（NOT_RECORDABLE）。自動削除、上書き、再試行はしない。
- 試験の期待値の改訂（厳格化のみ、削除なし）：停止要求の case、記録済み停止の case、広い入力の組み合わせの outcome 集合（PENDING_HUMAN が出なくなった）。

### 9.3 試験

8.1 同じ run・別 nonce、8.2 未承認の停止要求（全観測・view なし・限界なしでも Human Gate、port に聞かない）、8.3 記録済み WATCH_STOPPED（停止要求の有無にかかわらず Human Gate、NOT_RECORDABLE。再起動判定も Human Gate）、8.4 予算の境界（99 998 受理 / 99 999・100 000 拒否、容量ちょうどの記録に Gate を追記できる、1 件超過は NOT_RECORDABLE、小さい予算は先に Gate）、8.5 Human Gate の終端性（停止要求の有無にかかわらず `human_gate_open`）、8.6 正常な heartbeat と UNCONFIRMED での読み取り専用の継続、8.7 DONE・Signal・VM 操作の拒否（既存の全組み合わせ試験）、8.8 Port v3 の Receipt 拒否と 8.9 Production Refusal・Golden（全回帰）。すべて動的。WATCH_STOPPED を step が発行しないこと、停止 Gate が view より前にあること、nonce 照合が clock より前にあることは静的にも固定した。

### 9.4 Mutation

- 既存 245 件：すべて継続（削除・置換なし）。W28 は対象行が書き換わったため、同じ変異（記録済み停止の分岐を飛ばす）を新しい行に付け直した。B1 の 136 件は 129 件が動的、7 件が静的のみ（P14、O14、D03、D05、D13、D23、D24。理由は第 4 節と同じ）。B2-P1 の 109 件は 108 件が動的、1 件が静的のみ（N01）。
- 新規 14 件（Q01〜Q14）：nonce 照合の削除・無効化（Q01、Q14）、停止 Gate の削除・条件付け・理由の欠落（Q02、Q11、Q13）、記録済み停止の outcome・persistence・理由（Q03、Q04、Q12）、予約数と上限の式（Q05、Q06、Q07）、容量判定の削除と境界（Q08、Q09）、停止承認の定数（Q10）。14 件すべて動的に検出。Q10 はどのコードもこの定数を読まないため挙動上は等価で、定数値を確認する動的 assertion でだけ検出される。
- 合計 259 件、生存 0。動的 251、静的のみ 8、等価として扱うもの 2（D13：動的入力に対し等価、静的に検出。Q10：挙動上等価、定数の assertion で検出）。各 mutant の後と全体の最後に source を byte 単位で照合し、すべて元に戻った。

### 9.5 全回帰

第 5 節と同じ環境・同じコマンド。すべて終了コード 0：typecheck PASS、`npm test` node 1591 / 1591（2cf26a4 は 1585、+6）、vitest 438 / 438、generator 80 / 80、prep check PREP_STATIC_OK checks=95、check.test 202 / 202、ci.mjs PREP_CI_ENTRY_OK、test:b2-entry 155 / 155、test:b1 107 PASS・2 skipped（基準と同じ）、`git diff --check` 差分なし。Golden、Human Gate、Production Refusal の試験は `npm test` に含まれ PASS。変更は HD-0036-B2-P1-A1 第 6 節の 6 ファイルだけ。

### 9.6 NOT_PROVEN の追加

- 停止が承認されたこと（Operator Stop Authorization がない）。
- Ownership View と VM 名の独立した結合（Production では Run ID・Nonce・VM のすべてに結び付ける方式が必要）。

### 9.7 B2-P2 への必須設計課題（HD-0036-B2-P1-A1 第 5 節）

1. 監視時間の上限には、未承認の極端な値も設定できる（例：maxMonitoringMs に安全な整数の最大値近く）。PROVISIONAL_NOT_VERIFIED と表示するだけで、運用可能な値とその根拠は別の Human Decision で確定する。
2. Port v3 の readBack の内部で例外が起きた場合、読み戻し用 handle の解放が port の答えに現れない（現在は handles.readback を CLOSE_UNKNOWN とし Receipt を出さない）。実 Writer は readBack の中で開いた handle を必ず 1 回 close し、その結果を返す契約にする。close の結果が分からなければ CLOSE_UNKNOWN。
3. 読み戻しの途中失敗と、読み戻し handle の close が不明なときは Receipt を発行しない（Port v3 の現行規則を実 Writer でも保つ。試験で固定する）。
4. Lifecycle event の書き込みが失敗したとき：Human Gate の event を書けなければ、Watchdog は Gate のまま停止し、正常停止の記録がないことで次の起動も Human Gate になる（decideLifecycleStart の規則）。書けなかったことを NOT_RECORDABLE として記録・報告し、再試行や上書きはしない。
5. Production で Ownership View を Run ID・Nonce・VM に結び付ける方式（実ファイルの読み取り、Watchdog の入力に VM 名を加えるか、VM 名を Authorization の束縛から導くか）。B2-P3 の課題でもある。
