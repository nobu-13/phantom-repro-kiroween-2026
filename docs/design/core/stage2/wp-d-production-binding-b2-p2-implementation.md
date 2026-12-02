# WP-D Production Binding B2-P2 実装記録（HD-0036-B2-P2-OVERNIGHT-CODE-ONLY、コードのみ）

- 基準：d61f34cb92eb9f7e6f9462bcb5281d940efb0056。Architecture C（Human Gate 中心）。設計入力：HD-0036-B2-P2-D0 の回答（作業セッションの回答で、Repository 文書ではない）。
- 対象外：B2-P3（Production Binding の結線）、B3、B4。実 Filesystem 操作と試験、Signal、Lima / VM、Native Helper、child_process、Boot Session の実取得、Clock 実測、Trust Anchor 登録、鍵生成。
- 表記：【事実】コード・試験で確認、【設計】今回の判断、【未検証】実 OS 試験か Network が必要。Kiro の自己点検は独立監査ではない。

## 1. P2A Contract Hardening

### 1.1 Evidence Store Port v3.1 — `reference-probe-evidence-store.ts`（v3 は byte 単位で不変、末尾に追加）

- Root Fact v2（`EvidenceRootFactV2`）：describe の答えに dev / ino。不正なら open の前に `root:root_fact_identity_unavailable`。open した handle の identity が describe と違えば `FAILED_ROOT_OPEN_IDENTITY`（handle は 1 回 close、OPERATOR_REQUIRED）。往復の置換（ABA）は検出できない（NOT_PROVEN）。
- write の答え：WRITTEN / SHORT_WRITE / DISK_FULL / QUOTA_EXCEEDED（書けたバイト数つき）。WRITTEN で不足なら PARTIAL。新状態 `FAILED_SHORT_WRITE`、`FAILED_QUOTA_EXCEEDED`。
- readBack の答え：READ（bytes、identity、close）/ OPEN_FAILED（読み戻し handle なし）/ READ_FAILED（handle を開き、読み取りが失敗し、その 1 回の close の結果）。throw または閉じた形以外の答えは `CLOSE_UNKNOWN`（HD-0036-B2-P1-A1 §5.2 の欠陥 D-1' を修正）。close が CLOSED でなければ `FAILED_READBACK_CLOSE`。
- 不変：固定順序、handle ごとに close 1 回、全 close が CLOSED のときだけ Receipt、再試行・Cleanup なし。
- Receipt v3.1：`handleRelativeResolution: NOT_MET`、`pathResolution: PATH_BASED_TOCTOU_NOT_PROVEN`、`sameUidTampering: NOT_PROVEN`、`durability: NOT_PROVEN_ON_REAL_OS`。本番 Entry `storeEvidenceArtifactV31Production` は常に REFUSED。

### 1.2 Lifecycle start V2 — `reference-probe-lifecycle.ts`（v1 は不変、末尾に追加）

- Directory Fact：ABSENT / PRESENT_EMPTY / PRESENT_WITH_RECORD / UNKNOWN。UNKNOWN・不正値・file 一覧との矛盾は Human Gate（記録不能）。
- PRESENT_EMPTY：WATCH_STARTED を残せなかった過去の開始。Human Gate を seq 0 の HUMAN_GATE_OPENED として返す（v1 の Schema で許される先頭 event）。
- ABSENT：TEST だけ v1 の規則で開始（`startAttemptProof: TEST_ASSUMPTION`、`createDirectory: EXCLUSIVE_REQUIRED`）。PRODUCTION は `previous_start_attempt_not_proven`（`PREVIOUS_START_ATTEMPT_PROOF_AVAILABLE=false`）。どの V2 判断も `productionMonitoring: REFUSED`。
- `checkLifecycleEventFile`：書く前の検査（名前が seq、canonical v1、末尾改行 1 つ、digest 一致）。

### 1.3 Lifecycle Writer 判断コア — `reference-probe-lifecycle-writer.ts`（新規）

- `appendLifecycleEventFile`：1 event = 1 file = Port v3.1 の write once。event のバイトをそのまま書き、再 serialise しない。PRODUCTION は Port を呼ぶ前に NOT_ATTEMPTED。
- `persistHumanGate`：Gate の判断と永続化を分ける。結果は GATE_PERSISTED_PER_PORT / GATE_PERSIST_FAILED / NOT_RECORDABLE / ALREADY_RECORDED / GATE_PERSIST_REFUSED。どれでも outcome HUMAN_GATE、monitoring STOPPED、nextStart HUMAN_GATE。永続化できなければ `operatorNotice: HUMAN_GATE_NOT_PERSISTED`。Gate でない入力（CONTINUE など）は書かずに NOT_RECORDABLE。
- `decideRunRegistration`：発行済みの start V2 判断と、その WATCH_STARTED のバイトに一致する Receipt があるときだけ `REGISTER_TEST_ONLY`。PRODUCTION は REFUSED（Fake の Receipt は実 OS の永続化ではない）。

### 1.4 Heartbeat Writer 判断コア — `reference-probe-heartbeat-writer.ts`（新規）

- Heartbeat v1 は不変（`nextHeartbeatLine` の行をそのまま書く）。排他作成（既存ファイルは置換しない）、session 固定、seq 単調増加、1 行 1 write。
- 部分書き込み・失敗・throw・Disk Full・Quota・不正な答え・monotonic の逆行で STOPPED。以後は何も書かない（再試行・自動再開なし）。部分行は Torn Tail として残り、Watchdog の `assessHeartbeat` が TORN_TAIL（Human Gate）とする。close は 1 回。
- 真正性 NOT_PROVEN、Runner 終了 NOT_PROVEN、`HEARTBEAT_PATH_CONTRACT=null`（パス契約は未決定、HD-4）。

### 1.5 Production Facts Schema — `reference-probe-production-facts.ts`（新規）

- 閉じた Schema（run / effectiveUid / evidenceRoot / entries / bootSession / registry / ledger / journal / runnerIdentity）。各 fact は source、observedAt、trust を持つ。
- trust は TEST_FAKE / OBSERVED_NOT_VERIFIED / NOT_AVAILABLE だけで、TRUSTED は存在しない。PRODUCTION の値に TEST_FAKE の fact があれば拒否。run の source は AUTHORIZATION_ENVELOPE だけ（呼び出し側の Request ではない）、`signature: NOT_VERIFIED_HERE`。
- `productionFactsUseRules`：どの値でも必ず拒否理由を返す（`production_facts_issuer_not_bound`、`no_trusted_fact_status_exists`）。`PRODUCTION_FACTS_ISSUER_BOUND=false`。

### 1.6 試験（P2A）

- 動的：`wp-d-evidence-store.test.ts`（v3.1 の 6 件追加）、`wp-d-lifecycle-writer.test.ts`（6 件）、`wp-d-heartbeat-writer.test.ts`（3 件）、`wp-d-production-facts.test.ts`（2 件）。Fake は `test/support/evidence-store-v31-fake.ts`（Map の「ディスク」、ファイル操作なし）。
- 静的：`static:` で始まる 2 件（V31 の終端集合、start V2 の多層防御行）。
- 境界：`wp-d-readiness-boundary.test.ts` に新規 3 モジュールの import と利用者、`reference-probe-boundary.test.ts` にモジュール名 3 件（既存の規則は不変）。

### 1.7 Mutation（P2A）

- 既存 259 件：すべて継続。先行 mutant は各ファイルの `// --- HD-0036-B2-P2` 節より前（不変のコード）にだけ適用する規則で実行。251 件が動的、8 件が静的のみ（P14、O14、D03、D05、D13、D23、D24、N01。理由は従来どおり）、生存 0。
- 新規 57 件（E01〜E17 Port v3.1、F01〜F10 start V2、G01〜G13 writer、H01〜H09 heartbeat、P01〜P08 facts）：55 件が動的、2 件が静的のみ（E16：V31 の終端集合から新状態を外しても遷移表に項目がないため挙動上等価、F05：v1 が空でない記録で開始しないため到達しない多層防御）。初回生存 6 件のうち G05、G09、G13、H06 は試験を強化して動的に検出。
- 各 mutant の後に source の SHA-256 を照合。途中で Tool の時間切れにより 1 件（先行 L30）の適用が残り、手で復元した。HEAD の内容が現ファイルの完全な先頭部分であることを `cmp` で確認した。以後は 30 分未満の塊に分けて実行した。

## 2. P2B Filesystem Adapter コード

### 2.1 `reference-probe-evidence-fs-binding.ts`（新規、OS 操作の唯一のモジュール）

- Port v3.1 を注入 Syscall Table（`EvidenceFsSyscalls`：lstat、realpath、open、fstat、write、fsync、close、read、euid、flags）に写像する。import 時の副作用なし。
- TEST：`createEvidenceStorePortV31('TEST', syscalls)` は Fake の表だけを結ぶ。閉じていない表、flags の不正、node:fs の関数そのもの（`fs.openSync` など）を含む表は REFUSED。`'PRODUCTION'` は REFUSED。
- PRODUCTION：`openProductionEvidenceStorePortV31()` は `REAL_EVIDENCE_FS_EXECUTION_AUTHORIZED=false`（リテラル）のため常に REFUSED。node:fs の表（`nodeFsSyscalls`）はその判定の後でだけ作られ、どの試験・製品経路からも到達しない。CLI 引数・環境変数・呼び出し側の値で解除する経路はない。
- 実装：Root 検証（root と全祖先の lstat、realpath、dev / ino）、`O_RDONLY|O_DIRECTORY|O_NOFOLLOW` の root open と fstat、`O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW` 0600 の排他作成と fstat、短い書き込みのループ（ENOSPC→DISK_FULL、EDQUOT→QUOTA_EXCEEDED、進まない→SHORT_WRITE）、fsync、close 1 回（2 回目は OS に届けず UNKNOWN）、directory fsync、新しい fd での読み戻し（その fd は失敗時も 1 回 close し結果を返す）、root の再照合（fstat、lstat、realpath）、root close。
- 呼ばない API：unlink、rename、truncate、mkdir、chmod、chown、link、symlink、copy、writeFile、appendFile、rm、opendir、chdir。
- 契約の状態（`EVIDENCE_FS_BINDING_CONTRACT_STATUS`）：`open_relative_to_verified_directory_handle_no_toctou` は NOT_MET。`no_symbolic_link_followed_in_any_component` は NOT_MET_LAST_COMPONENT_ONLY。owner-only は mode bit だけ（ACL は見えない）。sync の水準は観測できない。NOT_PROVEN：path 再解決の TOCTOU、ABA 置換、同一 uid の改ざん、実 OS の永続性、ACL / file flags。process.chdir 方式は実装していない。
- 【未検証】`os.userInfo().uid` が effective uid を返すこと（libuv の実装に依存）。libuv が Apple で F_FULLFSYNC を使うか。どちらも実行していない。

### 2.2 Policy・境界の変更

- IO Allowance：`boundary.test.ts` の `IO_ALLOWANCES` に `'src/reference-probe-evidence-fs-binding.ts': ['node:fs', 'node:os']` を 1 行追加。ISOLATED_MODULES・ISOLATED_TOKENS は不変。
- `boundary.test.ts` の差分は追加だけ（削除 0 行、追加 40 行、変更前の写しと diff は Repository 外 `/private/tmp/hd0036b2p2/boundary.test.ts.before` と `.diff`）。追加した試験は、binding の node:fs / node:os の呼び出しを列挙で固定し、削除・rename・truncate・mkdir・chmod・link・child_process・process・chdir・動的 import がないこと、`nodeFsSyscalls()` が 1 回だけ認可判定の後で呼ばれること、src のどこからも import されず package entry から到達しないこと、binding の試験と Fake が node:fs / node:os を import しないことを確認する。
- 既存の拒否条件を弱めていないことの動的確認：Mutation K01〜K05（別の src モジュールへの `node:fs` import、binding の import、binding への child_process import、unlink / rename の追加）がすべて既存または追加の境界試験で失敗する。
- 既知の既存事項（変更していない）：`boundary.test.ts` の書き込み token 規則は、名前が `boundary.test.ts` で終わる試験ファイルをすべて対象外にする。`wp-d-readiness-boundary.test.ts` に追加した「node:fs の関数そのものを持つ表は REFUSED」の試験は関数を参照として渡すだけで呼ばないが、この対象外規則の内側にある。

### 2.3 試験（P2B）

- `test/support/evidence-fs-fake.ts`：Map 上の inode と fd 表。途中の symlink は辿り、O_NOFOLLOW は最後の要素だけ（ELOOP）、O_CREAT|O_EXCL は既存の最後の要素（dangling link も）を EEXIST。呼び出し前の hook（競合・置換・往復置換）と呼び出しごとの失敗注入。実ファイルに触れない。
- `wp-d-evidence-fs-binding.test.ts`（9 件、node:fs を import しない）：正常系と write once、短い書き込み、契約状態と本番 REFUSED、root / 祖先 / entry の symlink、作成時に置かれた link、describe と open の間の root 置換（検出）、ABA（検出されないことを固定）、競合作成、close 後の entry 置換、読み戻し後の root 置換、digest 不一致、mode 変更、Disk Full、Quota、各 sync・close の失敗、読み戻し途中の失敗、fd が残らないこと、close が 2 回届かないこと、祖先を同じ inode への link にした置換、作成後の fstat 失敗。

### 2.4 Mutation（P2B）

- 25 件（J01〜J20 binding、K01〜K05 境界）、すべて検出、生存 0。J は Fake 上の動的試験で検出。K は source を読む境界試験（名前は `static:` で始まらないが性質は静的）で検出。初回生存 J18（再照合の realpath 判定）と J19（作成後 fstat 失敗時の fd）は試験を追加して検出。

## 3. P2C Production Facts Adapter

### 3.1 `reference-probe-production-facts-adapter.ts`（新規、純粋）

- 取得元：run（runId、nonceDigest、vmName）は Authorization envelope のバイトだけから導く（`readAuthorizationFacts`）。呼び出し側の runId と vmName は照合にだけ使い、出所にしない。署名は Gate の責務で、ここでは検証しない（`signature: NOT_VERIFIED_HERE`）。
- 注入 Source：EffectiveUidSource、RootIdentitySource（Root Fact v2。P2B の binding の describeRoot と同じ形）、BootSessionSource、ProductionRecordReaders（registry / ledger / journal の読み取り契約だけ）。TEST の Source は閉じた Schema の JSON テキストからだけ発行する（`issueTestProductionFactSources`、Proxy やオブジェクトは読まずに拒否）。
- `BOOT_SESSION_SOURCE_AVAILABLE=false`（Node.js に macOS の boot session を読む API はなく、sysctl も subprocess も結線していない。取得方式は別の Human Decision）。`PRODUCTION_RECORD_READERS_BOUND=false`。Runner identity は NOT_AVAILABLE。
- PRODUCTION：Source に触れる前に REFUSED（`production_facts_issuer_not_bound`、`boot_session_source_not_available`、`production_record_readers_not_bound`）。Issuer は作っていない（`PRODUCTION_FACTS_ISSUER_BOUND=false`）。
- Trust の伝播：TEST の facts はすべて TEST_FAKE か NOT_AVAILABLE。`productionUse` は空にならない（本番で使えない理由）。
- Preflight との接続契約：`toProductionPreflightFacts` は常に REFUSED（`PRODUCTION_PREFLIGHT_FACTS_BOUND=false`、facts の production use rules、TEST facts なら `test_facts_never_production`）。TEST facts を `evaluateReferenceProbePreflight('PRODUCTION', ...)` に渡しても `production_preflight_facts_not_bound` で拒否される（試験で固定）。Preflight 本体は変更していない。

### 3.2 試験（P2C）

- `wp-d-production-facts-adapter.test.ts`（4 件、node:fs を import しない）：TEST facts の形と trust、envelope からの run 結合、PRODUCTION が Source に触れずに拒否されること（Proxy で確認）、呼び出し側の値と envelope の不一致・未発行 Source・root / uid の不正の拒否、Preflight 接続の拒否、P2 全体の結合（facts → start V2 → binding 経由の WATCH_STARTED → 登録判断 → Watchdog の Human Gate → その永続化、Disk Full のときの GATE_PERSIST_FAILED と次回起動の Human Gate）。
- 静的：`wp-d-readiness-boundary.test.ts` に run fact の出所（`auth.`）の固定 1 件。境界一覧に adapter の import と利用者、WP-B 境界にモジュール名。

### 3.3 Mutation（P2C）

- 16 件（C01〜C16）：15 件動的、1 件静的のみ（C05：facts の run を呼び出し側の値から作る変異。直前の照合で値が等しいことが保証されるため挙動上等価、静的に検出）。初回生存の C16（拒否時の productionUse）は試験を強化して検出。生存 0。

## 4. P2D 実 Filesystem 検証の準備（実行なし）

- 計画：`docs/design/core/stage2/wp-d-b2-p2d-real-fs-test-plan.md`。コード：`test/real-fs/real-fs-trial-plan.ts`（19 ケース、Failure Injection 定義、Preflight、Human Authorization Gate、Evidence 収集一覧、試験後の一覧）。
- 実行防止：`REAL_FS_TEST_AUTHORIZED=false`、`runRealFsTrial` は最初に REFUSED、その先の本番 Port も binding 側で REFUSED。計画ファイルは file system / OS / process モジュールを import せず、引数・環境変数を読まない（`boundary.test.ts` の追加試験で固定）。`.test.ts` ではなく npm script からも実行されない。
- Fake 検証：`wp-d-real-fs-trial-plan.test.ts`（3 件、node:fs を import しない）。19 ケースすべてが Fake 上で期待の Fail-closed 結果になり、descriptor が残らない。複合ケース（RF03、RF16、RF17）は生の答え（detail）を試験側で別に確認する。
- Mutation：12 件（R01〜R12）、10 件動的、2 件静的のみ（R08、R11：Fake 上の実際の答えが期待どおりのため、結果を固定しても挙動上等価。判定行を静的に固定）。初回生存の「結果の強制」系は detail の確認を加えて R12 を動的に検出。生存 0。
- `check.test.mjs` の後続 WP ファイル一覧は P2D で空にした（例外の 20 パスはすべて存在する）。
- 実 Filesystem Trial：NOT_RUN。

## 5. HD-0036-B2-P2-A1 Evidence Binding & Gate Persistence Integrity Closure

### 5.1 修正前の再現（4ab2feb、Fake だけ。`/private/tmp/hd0036b2p2a1/repro.ts`）

- P1-1：`persistHumanGate({origin:'TEST', gate:{outcome:'HUMAN_GATE', gatePersistence:'ALREADY_RECORDED'}})` は ALREADY_RECORDED / operatorNotice NONE。origin PRODUCTION でも同じ（PRODUCTION の拒否より前に到達）。
- P1-2：同じ WATCH_STARTED を `/Users/op/elsewhere` に保存した append でも `REGISTER_TEST_ONLY`。
- 修正後：P1-1 は TEST で NOT_RECORDABLE / HUMAN_GATE_NOT_PERSISTED、PRODUCTION で GATE_PERSIST_REFUSED / HUMAN_GATE_NOT_PERSISTED。P1-2 は REFUSED。

### 5.2 変更

- P1-1（`reference-probe-lifecycle-writer.ts`）：PRODUCTION をすべての判定の前に GATE_PERSIST_REFUSED とする（gate の中身を読まず、Port を呼ばない）。TEST 以外は NOT_RECORDABLE。Caller の ALREADY_RECORDED は受理せず NOT_RECORDABLE（`gate_already_recorded_not_verifiable`、`caller_stated_record_not_accepted`）。記録の確認には、Caller から独立に結び付いた Lifecycle 記録の Reader による Replay（この Run ID・Nonce、最後が HUMAN_GATE_OPENED）が必要で、この Scope にはない（`GATE_RECORD_VERIFICATION_AVAILABLE=false`）。そのため ALREADY_RECORDED は契約に残るが返されない。`operatorNotice` は GATE_PERSISTED_PER_PORT のときだけ NONE（その実 OS 永続性は引き続き NOT_PROVEN_ON_REAL_OS）。Signal、VM 操作、DONE は存在しない。Human Gate の終端性は不変。
- P1-2（`reference-probe-lifecycle.ts`、`reference-probe-lifecycle-writer.ts`）：start V2 に任意入力 `evidenceRoot` を加え、開始判断だけが期待 Lifecycle Root `<evidenceRoot>/lifecycle/<runId>` を持つ（`lifecycleRootBinding: CALLER_STATED_TEST_ONLY`）。append は書いた Root と Key を発行記録に残し、Receipt の rootDigest と key がその場所を指すときだけ PERSISTED_PER_PORT。登録は、期待 Root があること、開始 event が seq 0 の WATCH_STARTED で名前が `0000000000.json`、Root の最後の要素が event の runId であること、append の発行記録と Receipt の両方の Root・Key が期待に一致することを要求する。一致しても `rootBinding: CALLER_STATED_TEST_ONLY`、`authenticity: NOT_PROVEN`。独立した Root の Binding は発行できない（`INDEPENDENT_LIFECYCLE_ROOT_BINDING_AVAILABLE=false`）ので PRODUCTION は REFUSED のまま（`independent_lifecycle_root_binding_not_available` を追加）。`evidenceRoot` のない start は登録されない（`expected_lifecycle_root_not_bound`）。P2D の計画ファイル（承認範囲外）の挙動は変わらない。Evidence Store は変更していない。
- P2（`reference-probe-evidence-fs-binding.ts`）：TEST の表の検査は node:fs 関数そのものの同一性だけ（`TEST_SYSCALL_TABLE_CHECK: DIRECT_NODE_FS_FUNCTION_IDENTITY_ONLY`）。ラップした callback は通過する。bound の結果に `sideEffects: NOT_PROVEN`、`EVIDENCE_FS_BINDING_NOT_PROVEN` に `test_syscall_table_side_effects` を追加。JavaScript の任意の callback について副作用がないことは保証できない。より強い境界の提案（未実装）：TEST の Fake を src 内で plain-data の script から作り、binding はその発行物だけを結ぶ（Watchdog の Fake と同じ方式）。Fake の移動が必要で、承認範囲外。Production Refusal と IO Allowance は不変。誤解を招く試験名・説明を修正（第 2.1 節の「Fake の表だけを結ぶ」は、渡された表を結び、同一性検査は直接渡された node:fs 関数だけを拒否する、が正しい）。

### 5.3 Failure Case（試験）

- 偽造 ALREADY_RECORDED（3 形）の拒否と Port 未呼び出し。PRODUCTION + ALREADY_RECORDED / APPEND_EVENT_RETURNED / CONTINUE / undefined の拒否。未保存（Disk Full、Root Close 不明、競合）時の operatorNotice。
- 同じ WATCH_STARTED を別 Root（別 Directory、別 run の Directory、接頭辞が同じ Directory）に保存した Receipt の拒否（`watch_started_root_not_expected`）。Receipt の差し替え・append の複製の拒否。期待 Root のない start、不正な evidenceRoot。正当な TEST 登録。PRODUCTION の拒否理由。
- ラップした関数（Fake の open を包むもの、`fs.openSync` を包むもの）が同一性検査を通過すること（呼び出さない）。

### 5.4 Mutation

- 既存 369 件：すべて維持。P2A の G03、G08、G09、G11 は対象行が書き換わったため、同じ変異を新しい行に付け直した。再分類：
  - 振る舞いで検出：351 件。
  - 静的・ソース照合で検出：18 件。到達しない多層防御 7 件（P14、O14、D03、D05、D23、D24、N01）、等価 6 件（D13、E16、F05、C05、R08、R11）、境界規則のソース照合 5 件（K01〜K05）。
  - Q10（既存）は挙動上等価で、定数値の assertion だけで検出（振る舞いの 351 件に含まれるが、等価として扱う）。
- 新規 16 件（A01〜A16）：13 件を振る舞いで検出、3 件は静的のみ（A08、A09、A14：Receipt の root / key と発行記録は v3.1 の core で常に一致するため、片側の検査を外しても挙動上等価な多層防御。行を静的に固定）。
- 合計 385 件、生存 0。並行実行の誤り：既存 mutant の 2 つの塊を誤って同時に実行し、一方が `RESTORE_FAILED` を報告した。直後に作業ツリーを確認し、A1 の対象外ファイルは HEAD と一致、対象ファイルは意図した差分だけであることを確かめ、その 2 回の結果を破棄して全件を逐次に再実行した。上の数はその逐次実行の結果。

### 5.5 残る NOT_PROVEN

既存のものに加えて：Caller が述べた evidence root（独立した Binding なし）、記録済み Gate の確認（独立した Reader なし）、TEST の Syscall Table の副作用。

## 6. HD-0036-B2-P2-A2 Lifecycle Event Attribution & RF16 Validation Closure

### 6.1 修正前後の再現（Fake だけ。`/private/tmp/hd0036b2p2a2/repro.ts`）

- P1（8272062）：rp-ctl-plain-0001 の HUMAN_GATE_OPENED を `…/lifecycle/rp-other-0002`、`…/lifecycle/rp-ctl-plain-0001x`、`/Users/op/elsewhere` に渡すと、いずれも GATE_PERSISTED_PER_PORT / operatorNotice NONE（Port 呼び出し 11 回）。修正後：いずれも NOT_RECORDABLE / HUMAN_GATE_NOT_PERSISTED、Port 呼び出し 0 回。
- P2（8272062）：RF16 の本体を注入なし（対照）で実行しても `PERSISTED_PER_PORT/REFUSED/HUMAN_GATE`、登録拒否の理由は `expected_lifecycle_root_not_bound`（保存の成否と無関係）。修正後：対照は `REGISTERED_TEST_ONLY_NEXT_START_HUMAN_GATE`。

### 6.2 変更

- P1（`reference-probe-lifecycle-writer.ts`）：`lifecycleRootRulesForEvent`：保存先は正規化した絶対パスで、最後の 2 要素が `lifecycle` と event の runId に完全一致すること（LIFECYCLE_STORE_PATH_CONTRACT）。違えば `lifecycle_root_invalid` / `lifecycle_root_not_lifecycle_directory` / `lifecycle_root_not_of_event_run`。append は Port の前に NOT_ATTEMPTED。persistHumanGate は HUMAN_GATE_OPENED の確認の後、append の前に NOT_RECORDABLE（`gate_event_not_of_lifecycle_root_run`）、operatorNotice HUMAN_GATE_NOT_PERSISTED。結果に `eventAttribution`（run：`EVENT_RUN_ID_MATCHES_LIFECYCLE_ROOT_PATH` または `NOT_CHECKED`、nonce / session / issuer：NOT_PROVEN）。パスの一致は名前による対応だけで、独立した Binding ではない。PRODUCTION の拒否は最初のまま。Signal Authority NONE、Human Gate の終端性は不変。
- A1 の試験の厳格化：別 Directory に同じ WATCH_STARTED を保存する 3 例は、保存されず（NOT_ATTEMPTED、Port 呼び出し 0）登録も拒否されるようになった。A1 の Root 照合（`watch_started_root_not_expected`）は、同じ runId で別の evidence root の Directory という例で引き続き試験する。
- P2（`test/real-fs/real-fs-trial-plan.ts`）：TrialContext に `evidenceRoot`。RF16 は start に evidenceRoot を明示し、期待 Lifecycle Root が TrialContext の Root と一致することを確認（不一致は `EXPECTED_ROOT_NOT_CONTEXT_ROOT` として報告し判定しない）。detail に `rootMatches`、`registrationRules`。注入なしの対照は `REGISTERED_TEST_ONLY_NEXT_START_HUMAN_GATE`。

### 6.3 Failure Case（試験）

- 正しい Run の Human Gate 保存。別 Run の Gate を保存先へ、自 Run の Gate を別 Run の Directory へ、接頭辞だけ同じ Directory（`…0001x`）、runId が Directory 名の接頭辞（`…00011`）、lifecycle Directory でないもの、相対パス、`..`、末尾 `/`。拒否時の Port 未呼び出し、operatorNotice、`eventAttribution.run: NOT_CHECKED`。Port 失敗時の GATE_PERSIST_FAILED と operatorNotice。PRODUCTION の常時拒否。
- RF16：対照（保存成功で REGISTER_TEST_ONLY、次回起動は HUMAN_GATE）、EACCES（PERSIST_FAILED、REFUSED、理由 `watch_started_not_persisted`、次回起動は HUMAN_GATE）、どちらにも `expected_lifecycle_root_not_bound` がないこと、文脈の Root と期待 Root の不一致。

### 6.4 Mutation（逐次実行のみ）

- 既存 385 件：すべて維持（付け直しなし）。再分類：振る舞いで検出 363 件（既存 369 件の 350 件 + A1 の 13 件）、静的・ソース照合 21 件（既存 18 件 + A08、A09、A14）、等価・定数 Assertion 1 件（Q10：どのコードも読まない定数で、値の assertion だけで検出。振る舞いの数から除外）。
- 新規 10 件（B01〜B10）：10 件とも振る舞いで検出。初回生存の B06（拒否時の append の attribution）は assertion を加えて検出。
- 合計 395 件、生存 0。各 mutant の後と各塊の後に source の SHA-256 と作業ツリーの差分を照合した。

### 6.5 残る NOT_PROVEN

既存のものに加えて：event の nonce・session・発行元（独立した証明なし）、Root パスと runId の対応は名前による対応だけ（同一 uid による Directory の作成・置換は NOT_PROVEN）。

## 7. HD-0036-B2-P3-A RF16 Preflight Ordering Closure

### 7.1 修正前後の再現（Fake だけ。`/private/tmp/hd0036b2p3a/repro.ts`）

- 修正前（ce9419c）：TrialContext の Root が期待 Lifecycle Root と違う RF16（evidenceRoot `/Users/op/other-evidence`）は、結果は `EXPECTED_ROOT_NOT_CONTEXT_ROOT` だが、その前に append と registration を実行していた。Writer Port の呼び出し 12 回、Fake の syscall 26 回、Entry 1 件の書き込み、detail の persistence は PERSISTED_PER_PORT。
- 修正後：同じ入力で Port の呼び出し 0 回、syscall 0 回、Entry 0 件。detail は `{rootMatches:false, persistence:NOT_ATTEMPTED, registration:NOT_EVALUATED, registrationRules:'', nextStart:NOT_EVALUATED}`。

### 7.2 変更（`test/real-fs/real-fs-trial-plan.ts`、`test/wp-d-real-fs-trial-plan.test.ts` だけ）

- RF16：start 判断 → 期待 Root（`expectedLifecycleRoot`）→ Context の Root との照合 → 不一致なら即座に `EXPECTED_ROOT_NOT_CONTEXT_ROOT`（rule `expected_root_not_context_root`）を返す。一致したときだけ append、registration、次回起動の判断へ進む。最後の outcome の式から到達しない不一致の分岐を除いた。
- 試験の Fake Context：Writer Port の各操作を数える包み（portCalls）、Fake の syscall 数、Entry 数を加えた（試験ファイル内だけ。TrialContext の型は不変）。

### 7.3 Fake Failure Case

- A 対照：一致、保存成功、REGISTER_TEST_ONLY、次回起動 HUMAN_GATE、Port を経由していること（呼び出し > 0）、Entry 1 件。
- B EACCES：一致、PERSIST_FAILED、REFUSED（`watch_started_not_persisted`）、次回起動 HUMAN_GATE。
- C 不一致：別の evidence root（3 例）、Context の Root が別 run。いずれも Port 0 回、syscall 0 回、Entry 0 件、registration 未評価、descriptor 0。
- D 不正 Root：相対・`..`・末尾 `/`・空の evidence root、相対・`..` の Context Root。いずれも Fail-closed、Port 0 回、syscall 0 回、Entry 0 件。
- 実 Filesystem：この試験ファイルは node:fs を import しない（既存の静的境界）。REAL_FS_TEST_AUTHORIZED は false、`runRealFsTrial('RF16')` は REFUSED。

### 7.4 Mutation（逐次実行のみ）

- 既存 395 件：すべて維持（付け直しなし）。振る舞い 363、静的・ソース照合 21、等価・定数 Assertion 1（Q10）。
- 新規 5 件（P01 append を Root 検査の前に、P02 不一致の拒否を除去、P03 Port 未呼び出しの検証を無効化（計数器を数えない）、P04 対照を固定の成功結果へ、P05 対照の detail を固定の成功値へ）：5 件とも振る舞いで検出。静的のみ 0、等価 0。
- 合計 400 件、生存 0。各 mutant の後と各塊の後に source の SHA-256 と作業ツリーの差分を照合した。
